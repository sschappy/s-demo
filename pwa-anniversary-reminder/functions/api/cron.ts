/**
 * POST /api/cron
 *
 * 由 cron-job.org 每 5 分钟调用一次。需要 Bearer token。
 *
 * 流程：补货（物化未来 45 天的通知）→ 取出到期未发的 → 推送 → 记录 → 清理旧日志。
 */

import type { Env } from './_lib/env'
import { fail, json } from './_lib/http'
import { requireCronToken } from './_lib/auth-middleware'
import { createD1SchedulerDb } from './_lib/scheduler-db'
import { runCron } from '../../worker/cron'
import { sendPush } from '../../worker/push'

/** cron_runs 保留天数对应的毫秒数 */
const CRON_LOG_RETENTION_MS = 30 * 86400000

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

  // 日志自清理：删掉 30 天前的运行记录。
  //
  // cron_runs 只是排查用的运行日志，不参与任何业务逻辑。
  // 每 5 分钟一条 = 每天 288 条 = 每年 10.5 万条，只增不减迟早成为负担。
  // 留 30 天足够定位「某天为什么没推送」。
  //
  // 放在这里而不是单独的任务：cron 本来就在跑，顺手一条 SQL 零额外成本。
  // 失败不影响主流程（日志清理失败不该让推送报错），所以单独 catch。
  await env.DB.prepare('DELETE FROM cron_runs WHERE started_at < ?')
    .bind(startedAt - CRON_LOG_RETENTION_MS)
    .run()
    .catch(() => {})

  return json({ ok: true, ...result, durationMs: Date.now() - startedAt })
}