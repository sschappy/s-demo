/**
 * D1 数据访问层。
 *
 * 所有 SQL 都集中在这里，好处是：
 *   - 行格式转换只写一次，不会出现「这里 camelCase 那里 snake_case」
 *   - 换存储（比如将来加缓存）只改这一个文件
 *   - 业务代码里看不到 SQL 字符串拼接
 *
 * 多用户约束（重要）：
 *   除内部调试用的 countReminders 外，每个函数都必须带 ownerId。
 *   这是「数据隔离」的唯一保证——没有数据库层面的行级权限，
 *   完全靠这里每一条 WHERE 都写对。改动这个文件时必须检查：
 *   每一个查询是否都有 owner_id 条件。
 */

import type { Reminder } from '../../../shared/types'
import type { ReminderInput } from '../../../shared/reminder-input'
import type { D1Database } from './env'

/** 数据库里的行形状（snake_case） */
interface ReminderRow {
  id: string
  title: string
  note: string | null
  calendar_type: string
  year: number
  month: number
  day: number
  repeat_type: string
  repeat_interval: number
  time_of_day: string
  timezone: string
  advance_minutes: string
  color: string | null
  active: number
  created_at: string
  updated_at: string
}

/** 行 → 领域对象 */
export function rowToReminder(row: ReminderRow): Reminder {
  let advances: number[]
  try {
    const parsed = JSON.parse(row.advance_minutes)
    advances = Array.isArray(parsed) ? (parsed as number[]) : [0]
  } catch {
    advances = [0]
  }
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    calendarType: row.calendar_type as Reminder['calendarType'],
    year: row.year,
    month: row.month,
    day: row.day,
    repeatType: row.repeat_type as Reminder['repeatType'],
    repeatInterval: row.repeat_interval,
    timeOfDay: row.time_of_day,
    timezone: row.timezone,
    advanceMinutes: advances,
    color: row.color ?? null,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const SELECT_COLUMNS = `
  id, title, note, calendar_type, year, month, day,
  repeat_type, repeat_interval, time_of_day, timezone,
  advance_minutes, color, active, created_at, updated_at
`

/** 列出某个用户的全部提醒 */
export async function listReminders(db: D1Database, ownerId: string): Promise<Reminder[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM reminders
       WHERE owner_id = ?
       ORDER BY active DESC, created_at ASC`,
    )
    .bind(ownerId)
    .all<ReminderRow>()
  return results.map(rowToReminder)
}

/**
 * 取单条，但必须是该用户的。
 *
 * 条件里同时带 id 和 owner_id：别人的 id 查不到，返回 null。
 * 调用方随后返回 404 —— 而不是 403，避免泄露「这个 id 确实存在」。
 */
export async function getReminder(
  db: D1Database,
  ownerId: string,
  id: string,
): Promise<Reminder | null> {
  const row = await db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM reminders WHERE id = ? AND owner_id = ?`)
    .bind(id, ownerId)
    .first<ReminderRow>()
  return row ? rowToReminder(row) : null
}

export async function insertReminder(
  db: D1Database,
  ownerId: string,
  reminder: Reminder,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reminders (
        id, owner_id, title, note, calendar_type, year, month, day,
        repeat_type, repeat_interval, time_of_day, timezone,
        advance_minutes, color, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      reminder.id,
      ownerId,
      reminder.title,
      reminder.note,
      reminder.calendarType,
      reminder.year,
      reminder.month,
      reminder.day,
      reminder.repeatType,
      reminder.repeatInterval,
      reminder.timeOfDay,
      reminder.timezone,
      JSON.stringify(reminder.advanceMinutes),
      reminder.color,
      reminder.active ? 1 : 0,
      reminder.createdAt,
      reminder.updatedAt,
    )
    .run()
}

/** 更新。WHERE 带 owner_id，别人的数据改不动（返回 false） */
export async function updateReminder(
  db: D1Database,
  ownerId: string,
  id: string,
  input: ReminderInput,
  updatedAt: string,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE reminders SET
        title = ?, note = ?, calendar_type = ?, year = ?, month = ?, day = ?,
        repeat_type = ?, repeat_interval = ?, time_of_day = ?, timezone = ?,
        advance_minutes = ?, color = ?, active = ?, updated_at = ?
      WHERE id = ? AND owner_id = ?`,
    )
    .bind(
      input.title,
      input.note,
      input.calendarType,
      input.year,
      input.month,
      input.day,
      input.repeatType,
      input.repeatInterval,
      input.timeOfDay,
      input.timezone,
      JSON.stringify(input.advanceMinutes),
      input.color,
      input.active ? 1 : 0,
      updatedAt,
      id,
      ownerId,
    )
    .run()
  return (res.meta?.changes ?? 0) > 0
}

/** 删除。同样限制在本人数据上 */
export async function deleteReminder(
  db: D1Database,
  ownerId: string,
  id: string,
): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM reminders WHERE id = ? AND owner_id = ?')
    .bind(id, ownerId)
    .run()
  return (res.meta?.changes ?? 0) > 0
}

/**
 * 删除某条提醒尚未发送的通知。
 *
 * 什么时候需要：修改了提醒的时间/重复规则后，旧的排班已经失效，
 * 必须清掉未发的，否则会按旧规则推错时间。
 * 已发送的（sent_at 非空）保留，作为推送历史。
 *
 * 这里不需要 owner_id：调用方拿到 reminderId 之前已经通过了
 * getReminder 的归属校验，且 notifications 只按 reminder_id 关联。
 * 为防御起见仍加子查询限定，避免传入别人的 reminderId 时误删。
 */
export async function purgePendingNotifications(
  db: D1Database,
  ownerId: string,
  reminderId: string,
): Promise<number> {
  const res = await db
    .prepare(
      `DELETE FROM notifications
       WHERE reminder_id = ? AND sent_at IS NULL
         AND reminder_id IN (SELECT id FROM reminders WHERE id = ? AND owner_id = ?)`,
    )
    .bind(reminderId, reminderId, ownerId)
    .run()
  return res.meta?.changes ?? 0
}

/** 仅用于诊断，不参与业务权限 */
export async function countReminders(db: D1Database, ownerId: string): Promise<number> {
  const row = await db
    .prepare('SELECT count(*) AS n FROM reminders WHERE owner_id = ?')
    .bind(ownerId)
    .first<{ n: number }>()
  return row?.n ?? 0
}