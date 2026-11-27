/**
 * POST /api/auth/login  登录
 * POST /api/auth/logout 退出
 * GET  /api/auth/session 查询登录状态
 */

import type { Env } from '../_lib/env'
import { fail, isNonEmptyString, json, readJson } from '../_lib/http'
import {
  buildSessionSetCookie,
  createSessionCookie,
  passphraseMatches,
} from '../_lib/session'

/**
 * 失败计数：写在模块作用域，同一 Workers 实例内有效。
 *
 * 局限：实例重启或请求落到别的实例时计数归零。
 * 对单人应用来说够用——真正的防护是口令本身足够长。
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
  const expected = env.LOGIN_PASSPHRASE
  const secret = env.SESSION_SECRET
  if (!expected || !secret) {
    return fail('服务端未配置 LOGIN_PASSPHRASE 或 SESSION_SECRET', 500, 'auth_unconfigured')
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

  if (!passphrase || !passphraseMatches(passphrase, expected)) {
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
  const cookieValue = await createSessionCookie(secret, now)
  return json({ ok: true }, 200, {
    'set-cookie': buildSessionSetCookie(cookieValue, isSecure(request)),
  })
}