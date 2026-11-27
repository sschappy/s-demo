/**
 * SchedulerDb 的 D1 实现。
 *
 * worker/cron.ts 只依赖 SchedulerDb 接口（便于用内存实现测试），
 * 这个文件负责把那个接口接到真实的 D1 上。
 */

import type { Reminder } from '../../../shared/types'
import type { SchedulerDb } from '../../../worker/cron'
import type { D1Database } from './env'
import { rowToReminder } from './reminders-repo'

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

export function createD1SchedulerDb(db: D1Database): SchedulerDb {
  return {
    async listActiveReminders(): Promise<Reminder[]> {
      const { results } = await db
        .prepare(
          `SELECT id, title, note, calendar_type, year, month, day,
                  repeat_type, repeat_interval, time_of_day, timezone,
                  advance_minutes, active, created_at, updated_at
           FROM reminders WHERE active = 1`,
        )
        .all<ReminderRow>()
      return results.map(rowToReminder)
    },

    async existingKeys(reminderId: string, fromMs: number, toMs: number): Promise<Set<string>> {
      // 用 occurrence_at 过滤：fire_at 才是真正的触发时间，但补货窗口按发生时刻算
      const { results } = await db
        .prepare(
          `SELECT occurrence_at, advance_minutes FROM notifications
           WHERE reminder_id = ? AND occurrence_at >= ? AND occurrence_at <= ?`,
        )
        .bind(reminderId, fromMs, toMs)
        .all<{ occurrence_at: number; advance_minutes: number }>()

      return new Set(results.map((r) => `${reminderId}|${r.occurrence_at}|${r.advance_minutes}`))
    },

    async insertNotifications(rows): Promise<void> {
      if (rows.length === 0) return
      const nowIso = new Date().toISOString()
      const stmts = rows.map((r) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO notifications
             (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(r.id, r.reminderId, r.occurrenceAtMs, r.advanceMinutes, r.fireAtMs, nowIso),
      )
      // D1 batch 有单次语句数上限，分批提交
      const CHUNK = 50
      for (let i = 0; i < stmts.length; i += CHUNK) {
        await db.batch(stmts.slice(i, i + CHUNK))
      }
    },

    async claimDueNotifications(nowMs: number, limit: number) {
      // 排除重试次数过多的：一条通知连续失败 5 次后放弃。
      //
      // 为什么必须有上限：失败的通知 sent_at 保持 NULL，每 5 分钟会被
      // 重新捞出来推一次。如果是永久性错误（比如 APNs 的 BadWebPushTopic、
      // 订阅密钥损坏），会无限重试，白白消耗额度和日志。
      const { results } = await db
        .prepare(
          `SELECT id, reminder_id, occurrence_at, advance_minutes
           FROM notifications
           WHERE sent_at IS NULL AND fire_at <= ? AND attempts < 5
           ORDER BY fire_at ASC
           LIMIT ?`,
        )
        .bind(nowMs, limit)
        .all<{ id: string; reminder_id: string; occurrence_at: number; advance_minutes: number }>()

      return results.map((r) => ({
        id: r.id,
        reminderId: r.reminder_id,
        occurrenceAtMs: r.occurrence_at,
        advanceMinutes: r.advance_minutes,
      }))
    },

    async markSent(id: string, sentAtMs: number): Promise<void> {
      await db.prepare('UPDATE notifications SET sent_at = ? WHERE id = ?').bind(sentAtMs, id).run()
    },

    async markFailed(id: string, error: string): Promise<void> {
      await db
        .prepare(
          'UPDATE notifications SET attempts = attempts + 1, last_error = ? WHERE id = ?',
        )
        .bind(error.slice(0, 500), id)
        .run()
    },

    async deleteSubscription(endpoint: string): Promise<void> {
      await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).run()
    },

    async listSubscriptions() {
      const { results } = await db
        .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions')
        .all<{ id: string; endpoint: string; p256dh: string; auth: string }>()
      return results
    },
  }
}