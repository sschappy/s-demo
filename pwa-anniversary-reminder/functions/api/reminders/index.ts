/**
 * GET  /api/reminders  列出全部提醒
 * POST /api/reminders  新增提醒
 *
 * 需要登录会话。所有操作限定在当前会话所属用户的数据上。
 */

import type { Env } from '../_lib/env'
import { fail, json, readJson } from '../_lib/http'
import { requireSession } from '../_lib/auth-middleware'
import { toReminder, validateReminderInput } from '../../../shared/reminder-input'
import { insertReminder, listReminders } from '../_lib/reminders-repo'
import { withNext } from '../_lib/reminder-view'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok || !auth.uid) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const nowMs = Date.now()
  const reminders = await listReminders(env.DB, auth.uid)
  return json({ ok: true, reminders: reminders.map((r) => withNext(r, nowMs)), nowMs })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok || !auth.uid) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const raw = await readJson<unknown>(request)
  const result = validateReminderInput(raw)
  if (!result.ok) {
    return json({ ok: false, error: result.message, field: result.field }, 400)
  }

  const reminder = toReminder(result.value, crypto.randomUUID())
  await insertReminder(env.DB, auth.uid, reminder)
  return json({ ok: true, reminder: withNext(reminder, Date.now()) }, 201)
}