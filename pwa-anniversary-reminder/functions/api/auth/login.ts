/**
 * POST /api/auth/login  登录
 * POST /api/auth/logout 退出
 * GET  /api/auth/session 查询登录状态
 */

import type { Env } from '../_lib/env'
import { fail, isNonEmptyString, json, readJson } from '../_lib/http'
import { buildSessionSetCookie, createSessionCookie } from '../_lib/session'
import { dummyVerify, verifyPassphrase } from '../../../shared/passphrase'
import { listActiveUsers } from '../_lib/users-repo'

/**
 * 失败计数：写在模块作用域，同一 Workers 实例内有效。
 *
 * 局限：实例重启或请求落到别的实例时计数归零。
 * 对家庭/朋友规模的应用够用——真正的防护是口令本身足够长，
 * 加上 PBKDF2 让每次尝试都要付出计算成本。
 * 要做到严格限流需要 D1/KV 记状态，代价大于收益。
 */
const attempts = new Map<string, { count: number; until: number }>()
const MAX_ATTEMPTS = 5
const LOCK_MS = 15 * 60_000

function isSecure(request: Request): boolean {
  return new URL(request.url).protocol === 'https:'
}

function clientKey(request: Request): string {
  return request.headers.get('cf-connecting-ip') || 'unknown'
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SESSION_SECRET
  if (!secret) {
    return fail('服务端未配置 SESSION_SECRET', 500, 'auth_unconfigured')
  }

  const key = clientKey(request)
  const now = Date.now()
  const rec = attempts.get(key)
  if (rec && rec.count >= MAX_ATTEMPTS && now < rec.until) {
    const mins = Math.ceil((rec.until - now) / 60000)
    return fail(`尝试次数过多，请 ${mins} 分钟后再试`, 429, 'too_many_attempts')
  }

  const body = await readJson<{ passphrase?: unknown }>(request)
  const passphrase = body && isNonEmptyString(body.passphrase) ? body.passphrase : ''

  const users = await listActiveUsers(env.DB)

  // 遍历所有用户逐个比对，命中即记住，但**不提前退出**。
  //
  // 为什么不 break：提前退出会让响应时间随「用户排在列表第几位」变化，
  // 攻击者能据此判断命中位置。全部比完时间才稳定。
  // 用户数是个位数，这点开销可以忽略。
  let matchedUid: string | null = null
  for (const u of users) {
    const ok = passphrase ? await verifyPassphrase(passphrase, u.pass_hash) : false
    if (ok && matchedUid === null) matchedUid = u.id
  }

  // 没命中时也跑一次 PBKDF2，让「口令错」与「用户不存在」耗时接近，
  // 避免通过响应时间枚举用户。
  if (matchedUid === null && passphrase) {
    await dummyVerify(passphrase)
  }

  if (!matchedUid) {
    const count = rec && now < rec.until ? rec.count + 1 : 1
    attempts.set(key, { count, until: now + LOCK_MS })
    const left = MAX_ATTEMPTS - count
    return fail(
      left > 0 ? `口令不正确，还可尝试 ${left} 次` : '尝试次数过多，请 15 分钟后再试',
      left > 0 ? 401 : 429,
      'bad_passphrase',
    )
  }

  attempts.delete(key)
  const cookieValue = await createSessionCookie(secret, now, matchedUid)
  return json({ ok: true }, 200, {
    'set-cookie': buildSessionSetCookie(cookieValue, isSecure(request)),
  })
}