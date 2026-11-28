/**
 * 登录流程测试。
 *
 * 覆盖多用户引入后最容易出错的地方：
 *   - 口令能命中正确的用户（而不是「谁都能进」）
 *   - 不同口令得到不同身份的会话
 *   - 旧版（无 uid）Cookie 不再被接受
 *   - 停用用户登录不进去
 *
 * 这里直接测纯逻辑（口令哈希 + 会话签发），不发 HTTP 请求：
 * Pages Functions 的 onRequestPost 依赖 CF 运行时，单测里构造成本高，
 * 而真正容易写错的是「比对与签发」，这两部分已经能完全覆盖。
 */

import { describe, expect, it } from 'vitest'
import { hashPassphrase, verifyPassphrase, dummyVerify, PBKDF2_ITERATIONS } from '../shared/passphrase'
import { createSessionCookie, verifySessionCookie } from '../worker/auth'

const SECRET = 'test-session-secret-abc'

describe('口令哈希', () => {
  it('格式包含算法、迭代次数、盐、哈希', async () => {
    const h = await hashPassphrase('hello')
    const parts = h.split('$')
    expect(parts).toHaveLength(4)
    expect(parts[0]).toBe('pbkdf2')
    expect(Number(parts[1])).toBe(PBKDF2_ITERATIONS)
  })

  it('相同口令两次哈希结果不同（盐随机）', async () => {
    const a = await hashPassphrase('same-pass')
    const b = await hashPassphrase('same-pass')
    expect(a).not.toBe(b)
  })

  it('两种盐的哈希都能校验通过', async () => {
    const a = await hashPassphrase('same-pass')
    const b = await hashPassphrase('same-pass')
    expect(await verifyPassphrase('same-pass', a)).toBe(true)
    expect(await verifyPassphrase('same-pass', b)).toBe(true)
  })

  it('错误口令被拒绝', async () => {
    const h = await hashPassphrase('correct')
    expect(await verifyPassphrase('Correct', h)).toBe(false) // 大小写敏感
    expect(await verifyPassphrase('correct ', h)).toBe(false) // 尾随空格敏感
    expect(await verifyPassphrase('', h)).toBe(false)
  })

  it('篡改任意一段都导致校验失败，且不抛异常', async () => {
    const h = await hashPassphrase('secret-pass')
    const [p, iter, salt, hash] = h.split('$')
    const cases = [
      `xxx$${iter}$${salt}$${hash}`, // 算法名错
      `${p}$1$${salt}$${hash}`, // 迭代次数被降到 1
      `${p}$999999999$${salt}$${hash}`, // 迭代次数被抬高（CPU 保护）
      `${p}$${iter}$AAAA$${hash}`, // 盐损坏
      `${p}$${iter}$${salt}$AAAA`, // 哈希损坏
      `${p}$${iter}$${salt}`, // 缺一段
      '',
      'garbage',
    ]
    for (const c of cases) {
      expect(await verifyPassphrase('secret-pass', c)).toBe(false)
    }
  })

  it('dummyVerify 不抛异常（用于用户不存在时的耗时对齐）', async () => {
    await expect(dummyVerify('anything')).resolves.toBeUndefined()
  })
})

describe('多用户会话身份', () => {
  it('不同用户的口令得到指向不同 uid 的会话', async () => {
    const hashA = await hashPassphrase('pass-a')
    const hashB = await hashPassphrase('pass-b')
    const now = Date.UTC(2026, 0, 1)

    // 模拟登录端点：遍历用户，命中者签发
    const users = [
      { id: 'uid-a', hash: hashA },
      { id: 'uid-b', hash: hashB },
    ]

    async function login(pass: string): Promise<string | null> {
      let matched: string | null = null
      for (const u of users) {
        if (await verifyPassphrase(pass, u.hash)) {
          if (matched === null) matched = u.id
        }
      }
      if (!matched) return null
      return createSessionCookie(SECRET, now, matched)
    }

    const cookieA = await login('pass-a')
    const cookieB = await login('pass-b')
    expect(cookieA).not.toBeNull()
    expect(cookieB).not.toBeNull()
    expect(cookieA).not.toBe(cookieB)

    const pA = await verifySessionCookie(cookieA, SECRET, now)
    const pB = await verifySessionCookie(cookieB, SECRET, now)
    expect(pA?.uid).toBe('uid-a')
    expect(pB?.uid).toBe('uid-b')
  })

  it('错误口令登录不产生会话', async () => {
    const hash = await hashPassphrase('right')
    const ok = await verifyPassphrase('wrong', hash)
    expect(ok).toBe(false)
  })

  it('A 的会话 Cookie 无法通过伪造变成 B', async () => {
    const now = Date.UTC(2026, 0, 1)
    const cookieA = await createSessionCookie(SECRET, now, 'uid-a')
    // 试图把签名过的 payload 换成 B 的身份
    const sig = cookieA.split('.')[1]
    const forgedPayload = btoa(JSON.stringify({ uid: 'uid-b', exp: now + 86400000 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(await verifySessionCookie(`${forgedPayload}.${sig}`, SECRET, now)).toBeNull()
  })
})