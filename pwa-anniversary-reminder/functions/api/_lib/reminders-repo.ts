/**
 * D1 数据访问层。
 *
 * 所有 SQL 都集中在这里，好处是：
 *   - 行格式转换只写一次，不会出现「这里 camelCase 那里 snake_case」
 *   - 换存储（比如将来加缓存）只改这一个文件
 *   - 业务代码里看不到 SQL 字符串拼接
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
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const SELECT_COLUMNS = `
  id, title, note, calendar_type, year, month, day,
  repeat_type, repeat_interval, time_of_day, timezone,
  advance_minutes, active, created_at, updated_at
`

export async function listReminders(db: D1Database): Promise<Reminder[]> {
  const { results } = await db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM reminders ORDER BY active DESC, created_at ASC`)
    .all<ReminderRow>()
  return results.map(rowToReminder)
}

export async function getReminder(db: D1Database, id: string): Promise<Reminder | null> {
  const row = await db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM reminders WHERE id = ?`)
    .bind(id)
    .first<ReminderRow>()
  return row ? rowToReminder(row) : null
}

export async function insertReminder(db: D1Database, reminder: Reminder): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reminders (
        id, title, note, calendar_type, year, month, day,
        repeat_type, repeat_interval, time_of_day, timezone,
        advance_minutes, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      reminder.id,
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
      reminder.active ? 1 : 0,
      reminder.createdAt,
      reminder.updatedAt,
    )
    .run()
}

export async function updateReminder(
  db: D1Database,
  id: string,
  input: ReminderInput,
  updatedAt: string,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE reminders SET
        title = ?, note = ?, calendar_type = ?, year = ?, month = ?, day = ?,
        repeat_type = ?, repeat_interval = ?, time_of_day = ?, timezone = ?,
        advance_minutes = ?, active = ?, updated_at = ?
      WHERE id = ?`,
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
      input.active ? 1 : 0,
      updatedAt,
      id,
    )
    .run()
  return (res.meta?.changes ?? 0) > 0
}

export async function deleteReminder(db: D1Database, id: string): Promise<boolean> {
  const res = await db.prepare('DELETE FROM reminders WHERE id = ?').bind(id).run()
  return (res.meta?.changes ?? 0) > 0
}

/**
 * 删除某条提醒尚未发送的通知。
 *
 * 什么时候需要：修改了提醒的时间/重复规则后，旧的排班已经失效，
 * 必须清掉未发的，否则会按旧规则推错时间。
 * 已发送的（sent_at 非空）保留，作为推送历史。
 */
export async function purgePendingNotifications(db: D1Database, reminderId: string): Promise<number> {
  const res = await db
    .prepare('DELETE FROM notifications WHERE reminder_id = ? AND sent_at IS NULL')
    .bind(reminderId)
    .run()
  return res.meta?.changes ?? 0
}

export async function countReminders(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT count(*) AS n FROM reminders').first<{ n: number }>()
  return row?.n ?? 0
}