/**
 * GET /api/diag  部署诊断
 *
 * 返回运行时能看到什么：env 里有哪些绑定、D1 能否连通。
 * 排查「部署成功但接口卡住」这类问题用。
 *
 * 不返回任何密钥的值，只报告「存在/不存在」。
 * 上线后如果不需要，直接删掉这个文件。
 */

import type { Env } from './_lib/env'
import { json } from './_lib/http'
import { requireSession } from './_lib/auth-middleware'
import { listReminders } from './_lib/reminders-repo'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const envKeys = Object.keys(env).sort()
  const steps: Record<string, string> = {}

  // 分步诊断：每一步单独 try，定位到底哪一步卡住/抛错
  const t0 = Date.now()

  try {
    if (!env.DB) {
      steps.db = 'env.DB 不存在'
    } else {
      const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>()
      steps.db = row?.ok === 1 ? '连通' : `异常: ${JSON.stringify(row)}`
    }
  } catch (e) {
    steps.db = `抛错: ${e instanceof Error ? e.message : String(e)}`
  }
  steps.dbMs = String(Date.now() - t0)

  const t1 = Date.now()
  try {
    const auth = await requireSession(request, env)
    steps.session = auth.ok ? '通过' : `拒绝: ${auth.reason}`
  } catch (e) {
    steps.session = `抛错: ${e instanceof Error ? e.message : String(e)}`
  }
  steps.sessionMs = String(Date.now() - t1)

  const t2 = Date.now()
  try {
    const auth = await requireSession(request, env)
    if (auth.ok && auth.uid) {
      const list = await listReminders(env.DB, auth.uid)
      steps.listReminders = `返回 ${list.length} 条`
    } else {
      steps.listReminders = '跳过（未登录，无法得知归属人）'
    }
  } catch (e) {
    steps.listReminders = `抛错: ${e instanceof Error ? e.message : String(e)}`
  }
  steps.listMs = String(Date.now() - t2)

  return json({
    ok: true,
    envKeys,
    hasDB: Boolean(env.DB),
    hasSessionSecret: Boolean(env.SESSION_SECRET),
    hasCronToken: Boolean(env.CRON_TOKEN),
    hasVapidPublic: Boolean(env.VAPID_PUBLIC_KEY),
    hasVapidPrivate: Boolean(env.VAPID_PRIVATE_KEY),
    steps,
  })
}