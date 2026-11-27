/**
 * 通知物化。
 *
 * 核心思路（已在方案阶段确认）：
 *   不在推送时实时推算农历，而是提前把「未来的通知」写成数据库行。
 *   定时任务每次只做最简单的查询 + 推送，CPU 开销可预测。
 *
 * 幂等键：(reminderId, occurrenceAtMs, advanceMinutes)
 *   —— 同一提醒的同一次发生、同一个提前档位，只会推送一次。
 */

import { occurrencesInRange } from './recurrence'
import { DEFAULT_LUNAR_OPTIONS } from './lunar'
import type { LunarOptions, PendingNotification, Reminder } from './types'

/** 单条提醒单次物化最多生成的通知条数，防止配置异常导致爆量 */
const MAX_NOTIFICATIONS_PER_REMINDER = 200

/**
 * 把一条提醒在 [fromMs, toMs] 内需要推送的通知全部算出来。
 *
 * 每条「发生」会按 advanceMinutes 展开成多条通知：
 *   发生 2025-06-01 09:00，advanceMinutes=[0, 1440] 时
 *     → 2025-06-01 09:00（准时）
 *     → 2025-05-31 09:00（提前 1 天）
 *
 * 注意：提前提醒可能落在 fromMs 之前（如果发生本身就在 fromMs 附近），
 * 这里只返回 fireAtMs >= fromMs 的，避免重复推送历史通知。
 */
export function materializeNotifications(
  reminder: Reminder,
  fromMs: number,
  toMs: number,
  options: LunarOptions = DEFAULT_LUNAR_OPTIONS,
): PendingNotification[] {
  if (!reminder.active) return []

  const advances = normalizeAdvances(reminder.advanceMinutes)
  if (advances.length === 0) return []

  // 发生时刻最多比最早的通知时刻晚 maxAdvance 分钟，
  // 所以查询区间要向前扩展，否则会漏掉「提前提醒落在区间内」的发生。
  const maxAdvanceMs = Math.max(...advances) * 60000
  const occurrences = occurrencesInRange(reminder, fromMs, toMs + maxAdvanceMs, options)

  const out: PendingNotification[] = []
  for (const occ of occurrences) {
    for (const advance of advances) {
      const fireAtMs = occ.occurrenceAtMs - advance * 60000
      if (fireAtMs < fromMs) continue
      if (fireAtMs > toMs) continue
      out.push({
        reminderId: reminder.id,
        occurrenceAtMs: occ.occurrenceAtMs,
        advanceMinutes: advance,
        fireAtMs,
      })
      if (out.length >= MAX_NOTIFICATIONS_PER_REMINDER) return out
    }
  }

  // 按触发时间升序，方便调用方批量写入与调试
  out.sort((a, b) => a.fireAtMs - b.fireAtMs)
  return out
}

/**
 * 规整提前分钟数组：去重、去负值、升序。
 * 空数组视为「当天准时」。
 */
export function normalizeAdvances(advanceMinutes: number[]): number[] {
  const valid = (advanceMinutes ?? [])
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((n) => Math.round(n))
  const unique = Array.from(new Set(valid))
  if (unique.length === 0) return [0]
  return unique.sort((a, b) => a - b)
}

/** 生成幂等键，用于数据库唯一约束与测试断言 */
export function notificationKey(n: PendingNotification): string {
  return `${n.reminderId}|${n.occurrenceAtMs}|${n.advanceMinutes}`
}

/**
 * 计算「补货」需要覆盖的时间窗口终点。
 *
 * 补货策略：始终保证数据库里有未来至少 refillDays 天的通知。
 * refillDays 必须大于最大 advanceMinutes，否则会出现
 * 「发生还没写进库，但提前提醒已到期」的空洞。
 */
export function refillHorizonMs(
  nowMs: number,
  reminder: Reminder,
  refillDays: number,
): number {
  const advances = normalizeAdvances(reminder.advanceMinutes)
  const maxAdvanceDays = Math.ceil(Math.max(...advances) / 1440)
  return nowMs + (refillDays + maxAdvanceDays) * 86400000
}

/** 人类可读的提前量描述，用于通知文案 */
export function formatAdvanceLabel(advanceMinutes: number): string {
  if (advanceMinutes === 0) return '就是今天'
  if (advanceMinutes % 1440 === 0) {
    const days = advanceMinutes / 1440
    return `还有 ${days} 天`
  }
  if (advanceMinutes % 60 === 0) {
    const hours = advanceMinutes / 60
    return `还有 ${hours} 小时`
  }
  return `还有 ${advanceMinutes} 分钟`
}