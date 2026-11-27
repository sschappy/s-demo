/**
 * 重复规则引擎：把一条 Reminder 展开成未来的若干次「发生」。
 *
 * 与农历解耦的设计：
 *   - 公历提醒直接在公历日期上推进
 *   - 农历提醒先解析出该农历年的实际日期，再推进到下一个农历年
 *
 * 所有函数都是纯函数，给定相同输入必得相同输出，方便物化与幂等。
 */

import {
  addDays,
  addMonths,
  addYears,
  formatDate,
  localDateTimeToUtcMs,
  parseTimeOfDay,
  type CivilDate,
} from './dateutil'
import {
  addLunarMonths,
  DEFAULT_LUNAR_OPTIONS,
  formatLunarLabel,
  lunarToSolar,
  resolveLunarInYear,
  solarToLunar,
  type LunarDate,
} from './lunar'
import type { LunarOptions, Occurrence, Reminder } from './types'

/**
 * 农历提醒语义说明（重要，决定实现）：
 *
 *   - daily / weekly：按天推进，农历与公历无区别 → 走公历分支
 *   - yearly：每年同一「农历月日」→ 逐年解析（闰月、大小月每年不同）
 *   - monthly：每 N 个农历月的同一「农历日」→ 按月序推进
 *   - none：只发生一次，用起始日期
 */

/** 该提醒是否需要农历语义的逐年/逐月解析 */
function usesLunarSequence(reminder: Reminder): boolean {
  return (
    reminder.calendarType === 'lunar' &&
    (reminder.repeatType === 'yearly' || reminder.repeatType === 'monthly')
  )
}

/** 起始日期对应的公历日期 */
function baseSolarDate(reminder: Reminder): CivilDate | null {
  if (reminder.calendarType === 'solar') {
    return { year: reminder.year, month: reminder.month, day: reminder.day }
  }
  const solar = lunarToSolar({ year: reminder.year, month: reminder.month, day: reminder.day })
  return solar ? { year: solar.year, month: solar.month, day: solar.day } : null
}

/** 公历语义下第 k 次发生的日期 */
function nthSolarDate(reminder: Reminder, k: number, base: CivilDate): CivilDate {
  const n = reminder.repeatInterval
  switch (reminder.repeatType) {
    case 'none':
      return base
    case 'daily':
      return addDays(base, k * n)
    case 'weekly':
      return addDays(base, k * 7 * n)
    case 'monthly':
      return addMonths(base, k * n)
    case 'yearly':
      return addYears(base, k * n)
  }
}

/**
 * 农历语义下第 k 次发生的公历日期。
 * 返回 null 表示按 skip 策略该周期不提醒。
 */
function nthLunarDate(
  reminder: Reminder,
  k: number,
  options: LunarOptions,
): CivilDate | null {
  const base: LunarDate = { year: reminder.year, month: reminder.month, day: reminder.day }
  const n = reminder.repeatInterval

  let targetLunarYear: number
  let desiredMonth: number

  if (reminder.repeatType === 'yearly') {
    targetLunarYear = base.year + k * n
    desiredMonth = base.month
  } else {
    // monthly：按「真实农历月序列」推进 k*n 个月，闰月也计入
    const target = addLunarMonths(base.year, base.month, k * n)
    if (!target) return null
    targetLunarYear = target.year
    desiredMonth = target.month
  }

  const resolved = resolveLunarInYear(
    { year: targetLunarYear, month: desiredMonth, day: base.day },
    targetLunarYear,
    options,
  )
  if (!resolved) return null
  const solar = lunarToSolar(resolved)
  return solar ? { year: solar.year, month: solar.month, day: solar.day } : null
}

/** 农历标签；失败时退化为公历描述 */
function lunarLabelFor(date: CivilDate): string {
  const lunar = solarToLunar(date.year, date.month, date.day)
  if (!lunar) return formatDate(date)
  return formatLunarLabel(lunar)
}

/**
 * 估算 k 的起点，避免从 1970 年开始遍历。
 * 允许低估（多跑几轮），绝不高估（会漏掉发生）。
 */
function estimateStartIndex(reminder: Reminder, base: CivilDate, fromMs: number): number {
  if (reminder.repeatType === 'none') return 0
  const d = new Date(fromMs)
  const approxDays =
    (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) -
      Date.UTC(base.year, base.month - 1, base.day)) /
    86400000

  const n = reminder.repeatInterval
  let k: number
  switch (reminder.repeatType) {
    case 'daily':
      k = Math.floor(approxDays / n)
      break
    case 'weekly':
      k = Math.floor(approxDays / (7 * n))
      break
    case 'monthly':
      k = Math.floor(approxDays / (30 * n))
      break
    case 'yearly':
      k = Math.floor(approxDays / (365 * n))
      break
    default:
      k = 0
  }
  // 保守回退 2 个周期，弥补 30/365 天数近似带来的偏差
  return Math.max(0, k - 2)
}

/**
 * 生成某条提醒在 [fromMs, toMs] 区间内的所有发生（按时间升序）。
 */
export function occurrencesInRange(
  reminder: Reminder,
  fromMs: number,
  toMs: number,
  options: LunarOptions = DEFAULT_LUNAR_OPTIONS,
  maxCount = 500,
): Occurrence[] {
  if (!reminder.active) return []
  if (fromMs > toMs) return []
  if (reminder.repeatInterval < 1) return []
  if (maxCount <= 0) return []

  const time = parseTimeOfDay(reminder.timeOfDay)
  if (!time) return []

  const base = baseSolarDate(reminder)
  if (!base) return []

  const results: Occurrence[] = []
  let k = estimateStartIndex(reminder, base, fromMs)

  for (let guard = 0; guard < maxCount; guard++) {
    let date: CivilDate | null

    if (usesLunarSequence(reminder)) {
      date = nthLunarDate(reminder, k, options)
    } else {
      date = nthSolarDate(reminder, k, base)
    }

    if (date !== null) {
      const utcMs = localDateTimeToUtcMs(
        { ...date, hour: time.hour, minute: time.minute },
        reminder.timezone,
      )

      if (utcMs > toMs) break

      if (utcMs >= fromMs) {
        results.push({
          reminderId: reminder.id,
          localDate: formatDate(date),
          occurrenceAtMs: utcMs,
          lunarLabel: reminder.calendarType === 'lunar' ? lunarLabelFor(date) : null,
        })
      }
    }
    // date === null：skip 策略跳过该周期，继续下一个

    if (reminder.repeatType === 'none') break
    k++
  }

  // 按时间升序（safe-sorted，农历 skip 跳周期后顺序仍单调，这里兜底）
  results.sort((a, b) => a.occurrenceAtMs - b.occurrenceAtMs)
  return results
}

/**
 * 下一次发生（严格晚于 afterMs）。用于 UI 展示「还剩几天」。
 */
export function nextOccurrence(
  reminder: Reminder,
  afterMs: number,
  options: LunarOptions = DEFAULT_LUNAR_OPTIONS,
): Occurrence | null {
  if (!reminder.active) return null

  if (reminder.repeatType === 'none') {
    const time = parseTimeOfDay(reminder.timeOfDay)
    const base = baseSolarDate(reminder)
    if (!time || !base) return null
    const utcMs = localDateTimeToUtcMs(
      { ...base, hour: time.hour, minute: time.minute },
      reminder.timezone,
    )
    if (utcMs <= afterMs) return null
    return {
      reminderId: reminder.id,
      localDate: formatDate(base),
      occurrenceAtMs: utcMs,
      lunarLabel: reminder.calendarType === 'lunar' ? lunarLabelFor(base) : null,
    }
  }

  // 往后找 5 年，覆盖所有周期类型
  const horizon = afterMs + 5 * 366 * 86400000
  const list = occurrencesInRange(reminder, afterMs + 1, horizon, options, 120)
  return list[0] ?? null
}