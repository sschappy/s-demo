/**
 * 鉴权中间件。
 *
 * 权限模型（多用户）：
 *   - 阅读/修改自己的纪念日、订阅推送 → 需要会话，且会话必须带 uid
 *   - cron 端点 → 需要 Bearer token
 *
 * 关键变化：requireSession 现在返回 uid。
 * 所有业务代码必须用这个 uid 作为 ownerId 过滤数据，
 * 绝不能直接 execute 不带 ownerId 的查询。
 */

import { COOKIE_NAME, readCookie, verifySessionCookie } from './session'
import { getUser } from './users-repo'
import type { Env } from './env'

export interface AuthResult {
  ok: boolean
  /** 已登录用户 id。ok 为 true 时必然非空 */
  uid?: string
  reason?: string
}

/** 会话密钥来自环境变量 */
function sessionSecret(env: Env): string | null {
  return env.SESSION_SECRET || null
}

/**
 * 校验会话 Cookie，成功时带回用户 id。
 *
 * 除签名与过期外，还会查一次用户状态。
 * 为什么必须查：签名 Cookie 一旦签发就固定有效 30 天，
 * 若只验签名，被停用的用户仍能用旧 Cookie 访问全部接口——
 * 「停用」就成了只影响前端显示的空操作。
 *
 * 代价是每个请求多一次 D1 查询。D1 读延迟在个位数毫秒，
 * 相对「停用不生效」这种安全问题，值得。
 */
export async function requireSession(
  request: Request,
  env: Env,
  nowMs = Date.now(),
): Promise<AuthResult> {
  const secret = sessionSecret(env)
  if (!secret) return { ok: false, reason: '服务端未配置 SESSION_SECRET' }

  const cookie = readCookie(request.headers.get('cookie'), COOKIE_NAME)
  const payload = await verifySessionCookie(cookie, secret, nowMs)
  if (!payload) return { ok: false, reason: '未登录或会话已过期' }

  const user = await getUser(env.DB, payload.uid)
  if (!user) return { ok: false, reason: '用户不存在' }
  if (user.disabled) return { ok: false, reason: '账号已停用' }

  return { ok: true, uid: payload.uid }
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