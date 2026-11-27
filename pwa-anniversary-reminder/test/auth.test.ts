import { describe, expect, it } from 'vitest'
import {
  buildClearCookie,
  buildSessionSetCookie,
  createSessionCookie,
  passphraseMatches,
  readCookie,
  verifySessionCookie,
} from '../worker/auth'

const SECRET = 'test-secret-do-not-use-in-prod'
const NOW = Date.UTC(2025, 0, 1)

describe('会话 Cookie 签发与校验', () => {
  it('刚签发的 Cookie 有效', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    expect(await verifySessionCookie(c, SECRET, NOW)).toBe(true)
  })

  it('30 天内仍然有效', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    const in29d = NOW + 29 * 86400000
    expect(await verifySessionCookie(c, SECRET, in29d)).toBe(true)
  })

  it('过期后失效', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    const after31d = NOW + 31 * 86400000
    expect(await verifySessionCookie(c, SECRET, after31d)).toBe(false)
  })

  it('换密钥后失效（防止密钥泄露前的旧会话被复用）', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    expect(await verifySessionCookie(c, 'other-secret', NOW)).toBe(false)
  })

  it('篡改 payload 后失效', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    const [payload, sig] = c.split('.')
    // 伪造一个远期过期时间
    const forged = btoa(JSON.stringify({ exp: NOW + 999 * 86400000 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    const tampered = `${forged}.${sig}`
    expect(await verifySessionCookie(tampered, SECRET, NOW)).toBe(false)
    void payload
  })

  it('篡改签名后失效', async () => {
    const c = await createSessionCookie(SECRET, NOW)
    const [payload] = c.split('.')
    expect(await verifySessionCookie(`${payload}.AAAA`, SECRET, NOW)).toBe(false)
  })

  it('空值、格式错误都返回 false 而不抛异常', async () => {
    expect(await verifySessionCookie(null, SECRET, NOW)).toBe(false)
    expect(await verifySessionCookie('', SECRET, NOW)).toBe(false)
    expect(await verifySessionCookie('nodot', SECRET, NOW)).toBe(false)
    expect(await verifySessionCookie('.sig', SECRET, NOW)).toBe(false)
    expect(await verifySessionCookie('payload.', SECRET, NOW)).toBe(false)
    expect(await verifySessionCookie('abc.!!!invalid!!!', SECRET, NOW)).toBe(false)
  })

  it('同一时刻签发的 Cookie 稳定可复现', async () => {
    const a = await createSessionCookie(SECRET, NOW)
    const b = await createSessionCookie(SECRET, NOW)
    expect(a).toBe(b)
  })
})

describe('Cookie 头解析', () => {
  it('取出指定 Cookie', () => {
    expect(readCookie('a=1; anniv_session=xyz; b=2', 'anniv_session')).toBe('xyz')
  })

  it('不存在返回 null', () => {
    expect(readCookie('a=1; b=2', 'anniv_session')).toBeNull()
    expect(readCookie(null, 'anniv_session')).toBeNull()
  })

  it('值可能含等号（base64url 不会有，但防御性处理）', () => {
    expect(readCookie('anniv_session=abc.def', 'anniv_session')).toBe('abc.def')
  })
})

describe('Set-Cookie 构造', () => {
  it('包含安全属性', () => {
    const h = buildSessionSetCookie('v', true)
    expect(h).toContain('HttpOnly')
    expect(h).toContain('SameSite=Strict')
    expect(h).toContain('Secure')
    expect(h).toContain('Path=/')
  })

  it('非 HTTPS 时不加 Secure（本地开发）', () => {
    expect(buildSessionSetCookie('v', false)).not.toContain('Secure')
  })

  it('清除 Cookie 时 Max-Age=0', () => {
    expect(buildClearCookie(true)).toContain('Max-Age=0')
  })
})

describe('口令比较', () => {
  it('正确口令返回 true', () => {
    expect(passphraseMatches('correct-horse', 'correct-horse')).toBe(true)
  })

  it('错误口令返回 false', () => {
    expect(passphraseMatches('wrong', 'correct-horse')).toBe(false)
  })

  it('长度不同返回 false', () => {
    expect(passphraseMatches('short', 'much-longer-passphrase')).toBe(false)
  })

  it('空口令不会匹配非空期望值', () => {
    expect(passphraseMatches('', 'abc')).toBe(false)
  })
})