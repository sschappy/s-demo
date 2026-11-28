/**
 * POST /api/push/subscribe
 *
 * 保存（或更新）一条推送订阅，归属当前登录用户。
 *
 * 幂等：以 endpoint 为唯一键。iOS 的 pushManager.subscribe 在已订阅时会
 * 抛错，所以前端会先 getSubscription，有新订阅或密钥轮换时才走到这里。
 * 这里的 upsert 保证「同一台设备重复上报」不会产生多条记录。
 *
 * 关于 owner_id 与 endpoint 的相互作用：
 *   endpoint 由推送服务生成，全局唯一，因此不同用户理论上不会撞。
 *   但这里仍然在 upsert 时覆盖 owner_id —— 如果一台设备先登录了 A
 *   又登录了 B，订阅会转给 B。这是正确的语义：订阅属于「当前这台
 *   设备的当前用户」，否则 A 的提醒会推到已经换了人的手机上。
 */

import type { Env } from '../_lib/env'
import { fail, isNonEmptyString, ok, readJson } from '../_lib/http'
import { requireSession } from '../_lib/auth-middleware'

interface SubscribeBody {
  endpoint?: unknown
  keys?: { p256dh?: unknown; auth?: unknown }
  userAgent?: unknown
}

const MAX_ENDPOINT_LENGTH = 1024

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok || !auth.uid) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const body = await readJson<SubscribeBody>(request)
  if (!body) return fail('请求体不是合法 JSON', 400, 'bad_json')

  const { endpoint, keys } = body
  if (!isNonEmptyString(endpoint) || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return fail('endpoint 缺失或过长', 400, 'bad_endpoint')
  }
  if (!endpoint.startsWith('https://')) {
    return fail('endpoint 必须是 https', 400, 'bad_endpoint')
  }
  if (!keys || !isNonEmptyString(keys.p256dh) || !isNonEmptyString(keys.auth)) {
    return fail('keys.p256dh / keys.auth 缺失', 400, 'bad_keys')
  }

  const nowIso = new Date().toISOString()
  const userAgent = isNonEmptyString(body.userAgent) ? body.userAgent.slice(0, 512) : null

  // 以 endpoint 为幂等键：已存在则刷新密钥、归属与时间，不新建行
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, owner_id, endpoint, p256dh, auth, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       owner_id = excluded.owner_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent`,
  )
    .bind(
      crypto.randomUUID(),
      auth.uid,
      endpoint,
      keys.p256dh,
      keys.auth,
      userAgent,
      nowIso,
    )
    .run()

  // 只查回本人的订阅，避免通过 id 探测别人的订阅
  const row = await env.DB.prepare(
    'SELECT id FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?',
  )
    .bind(endpoint, auth.uid)
    .first<{ id: string }>()

  return ok({ subscriptionId: row?.id ?? null })
}