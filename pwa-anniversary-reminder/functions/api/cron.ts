/**
 * POST /api/cron
 *
 * 由 GitHub Actions 每 5 分钟调用一次。需要 Bearer token。
 *
 * 流程：补货（物化未来 45 天的通知）→ 取出到期未发的 → 推送 → 记录。
 */

import type { Env } from './_lib/env'
import { fail, json } from './_lib/http'
import { requireCronToken } from './_lib/auth-middleware'
import { createD1SchedulerDb } from './_lib/scheduler-db'
import { runCron } from '../../worker/cron'
import { sendPush } from '../../worker/push'

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = requireCronToken(request, env)
  if (!auth.ok) return fail(auth.reason || '未授权', 401, 'unauthorized')

  const vapidPrivateKey = env.VAPID_PRIVATE_KEY
  const vapidPublicKey = env.VAPID_PUBLIC_KEY
  if (!vapidPrivateKey || !vapidPublicKey) {
    return fail('服务端未配置 VAPID 密钥', 500, 'vapid_unconfigured')
  }

  const vapid = {
    subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey,
  }

  const startedAt = Date.now()
  const db = createD1SchedulerDb(env.DB)

  let result
  try {
    result = await runCron(db, (sub, payload) => sendPush(sub, payload, vapid), {
      nowMs: startedAt,
      batchSize: 10,
      refillDays: 45,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // 记录失败，便于在 cron_runs 里查到「为什么没推送」
    await env.DB.prepare(
      `INSERT INTO cron_runs (id, started_at, finished_at, note) VALUES (?, ?, ?, ?)`,
    )
      .bind(crypto.randomUUID(), startedAt, Date.now(), `错误: ${msg.slice(0, 300)}`)
      .run()
      .catch(() => {})
    return fail(`调度失败: ${msg}`, 500, 'cron_failed')
  }

  await env.DB.prepare(
    `INSERT INTO cron_runs (id, started_at, finished_at, picked, sent, failed, refilled, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      startedAt,
      Date.now(),
      result.picked,
      result.sent,
      result.failed,
      result.refilled,
      result.skipped > 0 ? `无订阅丢弃 ${result.skipped} 条` : null,
    )
    .run()
    .catch(() => {})

  return json({ ok: true, ...result, durationMs: Date.now() - startedAt })
}