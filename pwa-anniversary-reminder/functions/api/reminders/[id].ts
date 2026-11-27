/**
 * GET    /api/reminders/:id  读取单条
 * PUT    /api/reminders/:id  修改
 * DELETE /api/reminders/:id  删除
 *
 * 需要登录会话。
 */

import type { Env } from '../_lib/env'
import { fail, json, ok, readJson } from '../_lib/http'
import { requireSession } from '../_lib/auth-middleware'
import { validateReminderInput } from '../../../shared/reminder-input'
import {
  deleteReminder,
  getReminder,
  purgePendingNotifications,
  updateReminder,
} from '../_lib/reminders-repo'
import { withNext } from '../_lib/reminder-view'

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const id = params.id
  if (!id) return fail('缺少提醒 id', 400, 'bad_id')

  const reminder = await getReminder(env.DB, id)
  if (!reminder) return fail('提醒不存在', 404, 'not_found')
  return json({ ok: true, reminder: withNext(reminder, Date.now()) })
}

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const id = params.id
  if (!id) return fail('缺少提醒 id', 400, 'bad_id')

  const existing = await getReminder(env.DB, id)
  if (!existing) return fail('提醒不存在', 404, 'not_found')

  const raw = await readJson<unknown>(request)
  const result = validateReminderInput(raw)
  if (!result.ok) {
    return json({ ok: false, error: result.message, field: result.field }, 400)
  }

  const changed = await updateReminder(env.DB, id, result.value, new Date().toISOString())
  if (!changed) return fail('更新失败', 500, 'update_failed')

  // 时间或重复规则改了，按旧规则物化的未发通知全部作废，
  // 否则会按旧时间推送。已发送的保留作为历史。
  const purged = await purgePendingNotifications(env.DB, id)

  const updated = await getReminder(env.DB, id)
  return json({
    ok: true,
    reminder: updated ? withNext(updated, Date.now()) : null,
    purgedNotifications: purged,
  })
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const id = params.id
  if (!id) return fail('缺少提醒 id', 400, 'bad_id')

  const deleted = await deleteReminder(env.DB, id)
  if (!deleted) return fail('提醒不存在', 404, 'not_found')
  // notifications 有 ON DELETE CASCADE，无需手动清
  return ok({ deleted: id })
}