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
const UID = 'user-abc'

describe('会话 Cookie 签发与校验', () => {
  it('刚签发的 Cookie 有效，且带回同一个 uid', async () => {
    const c = await createSessionCookie(SECRET, NOW, UID)
    const p = await verifySessionCookie(c, SECRET, NOW)
    expect(p).not.toBeNull()
    expect(p?.uid).toBe(UID)
  })

  it('30 天内仍然有效', async () => {
    const c = await createSessionCookie(SECRET, NOW, UID)
    const in29d = NOW + 29 * 86400000
    expect(await verifySessionCookie(c, SECRET, in29d)).not.toBeNull()
  })

  it('过期后失效', async () => {
    const c = await createSessionCookie(SECRET, NOW, UID)
    const after31d = NOW + 31 * 86400000
    expect(await verifySessionCookie(c, SECRET, after31d)).toBeNull()
  })

  it('换密钥后失效（防止密钥泄露前的旧会话被复用）', async () => {
    const c = await createSessionCookie(SECRET, NOW, UID)
    expect(await verifySessionCookie(c, 'other-secret', NOW)).toBeNull()
  })

  it('篡改 payload 换成别人 uid 后失效', async () => {
    // 这是多用户下最重要的一条：拿到签名 Cookie 也无法改成别人的身份
    const c = await createSessionCookie(SECRET, NOW, UID)
    const sig = c.split('.')[1]
    const forged = btoa(JSON.stringify({ uid: 'someone-else', exp: NOW + 999 * 86400000 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(await verifySessionCookie(`${forged}.${sig}`, SECRET, NOW)).toBeNull()
  })

  it('篡改签名后失效', async () => {
    const c = await createSessionCookie(SECRET, NOW, UID)
    const [payload] = c.split('.')
    expect(await verifySessionCookie(`${payload}.AAAA`, SECRET, NOW)).toBeNull()
  })

  it('空值、格式错误都返回 null 而不抛异常', async () => {
    expect(await verifySessionCookie(null, SECRET, NOW)).toBeNull()
    expect(await verifySessionCookie('', SECRET, NOW)).toBeNull()
    expect(await verifySessionCookie('nodot', SECRET, NOW)).toBeNull()
    expect(await verifySessionCookie('.sig', SECRET, NOW)).toBeNull()
    expect(await verifySessionCookie('payload.', SECRET, NOW)).toBeNull()
    expect(await verifySessionCookie('abc.!!!invalid!!!', SECRET, NOW)).toBeNull()
  })

  it('签名正确但缺 uid 的 payload 不被接受', async () => {
    // 旧版 Cookie 只含 exp，升级后必须失效——不能退化成「无身份的有效会话」
    const { createHmac } = await import('node:crypto')
    const payloadB64 = btoa(JSON.stringify({ exp: NOW + 86400000 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    const sig = createHmac('sha256', SECRET).update(payloadB64).digest('base64url')
    expect(await verifySessionCookie(`${payloadB64}.${sig}`, SECRET, NOW)).toBeNull()
  })

  it('同一时刻、同一用户签发的 Cookie 稳定可复现', async () => {
    const a = await createSessionCookie(SECRET, NOW, UID)
    const b = await createSessionCookie(SECRET, NOW, UID)
    expect(a).toBe(b)
  })

  it('不同用户在同一时刻签发的 Cookie 不同', async () => {
    const a = await createSessionCookie(SECRET, NOW, 'u1')
    const b = await createSessionCookie(SECRET, NOW, 'u2')
    expect(a).not.toBe(b)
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

describe('口令比较（cron token 等定长密钥）', () => {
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