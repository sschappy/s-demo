import type { Reminder } from '../../../shared/types'
import { nextOccurrence } from '../../../shared/recurrence'
import { utcMsToLocalDateTime } from '../../../shared/dateutil'

/**
 * 两个时刻之间相差几个「日历日」。
 *
 * 必须按日历日算，不能拿毫秒差除以 86400000：
 * 现在 15:00、提醒 23:00，毫秒差 8 小时，除以一天得 0.33，
 * 向上取整变成 1 —— 于是「今晚 8 小时后」被显示成「明天」。
 *
 * 正确语义：只要还在同一个本地日期，就是 0 天。
 */
export function calendarDaysBetween(fromMs: number, toMs: number, timezone: string): number {
  const a = utcMsToLocalDateTime(fromMs, timezone)
  const b = utcMsToLocalDateTime(toMs, timezone)
  // 用 UTC 锚点做纯日期差，避开夏令时
  const aDay = Date.UTC(a.year, a.month - 1, a.day)
  const bDay = Date.UTC(b.year, b.month - 1, b.day)
  return Math.round((bDay - aDay) / 86400000)
}

/**
 * 把提醒转成前端要的形状：补上「下一次发生」与「还剩多久」。
 *
 * next 里给前端两组信息，语义严格区分：
 *   daysLeft    按日历日算的天数差（0 = 今天）
 *   inMinutes   距离发生的实际分钟数（用于「就是今天 3 小时后」这类精确描述）
 */
export function withNext(reminder: Reminder, nowMs: number) {
  const next = nextOccurrence(reminder, nowMs)
  if (!next) {
    return { ...reminder, next: null }
  }

  const atMs = next.occurrenceAtMs
  return {
    ...reminder,
    next: {
      localDate: next.localDate,
      atMs,
      lunarLabel: next.lunarLabel,
      daysLeft: calendarDaysBetween(nowMs, atMs, reminder.timezone),
      inMinutes: Math.max(0, Math.round((atMs - nowMs) / 60000)),
    },
  }
}