/**
 * 鉴权中间件。
 *
 * 权限模型（这个应用是单人用的）：
 *   - 阅读/修改自己的纪念日、订阅推送 → 需要会话（登录后拿到的签名 Cookie）
 *   - cron 端点 → 需要 Bearer token（只有 GitHub Actions 知道）
 *
 * 为什么订阅也要登录：
 *   订阅表里存的是 endpoint（一个能向该设备发推送的地址）。
 *   如果谁都能写，攻击者可以把自己的订阅塞进库，然后……其实也拿不到推送，
 *   因为推送内容是所有订阅共享的。真正的风险是「谁能看到有哪些设备订阅了」，
 *   以及「攻击者能不能塞无效订阅让 cron 反复失败」。所以仍然要求登录。
 */

import { COOKIE_NAME, readCookie, verifySessionCookie } from './session'
import type { Env } from './env'

export interface AuthResult {
  ok: boolean
  reason?: string
}

/** 会话密钥来自环境变量 */
function sessionSecret(env: Env): string | null {
  return env.SESSION_SECRET || null
}

/** 校验会话 Cookie */
export async function requireSession(
  request: Request,
  env: Env,
  nowMs = Date.now(),
): Promise<AuthResult> {
  const secret = sessionSecret(env)
  if (!secret) return { ok: false, reason: '服务端未配置 SESSION_SECRET' }

  const cookie = readCookie(request.headers.get('cookie'), COOKIE_NAME)
  const valid = await verifySessionCookie(cookie, secret, nowMs)
  return valid ? { ok: true } : { ok: false, reason: '未登录或会话已过期' }
}

/**
 * 校验 cron 的 Bearer token。
 *
 * 用常量时间比较，避免时序攻击泄露 token。
 */
export function requireCronToken(request: Request, env: Env): AuthResult {
  const expected = env.CRON_TOKEN
  if (!expected) return { ok: false, reason: '服务端未配置 CRON_TOKEN' }

  const header = request.headers.get('authorization') || ''
  const m = /^Bearer\s+(.+)$/i.exec(header)
  if (!m || !m[1]) return { ok: false, reason: '缺少 Bearer token' }

  const got = m[1].trim()
  if (got.length !== expected.length) return { ok: false, reason: 'token 不正确' }

  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0 ? { ok: true } : { ok: false, reason: 'token 不正确' }
}