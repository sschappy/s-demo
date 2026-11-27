/**
 * 农历支持。
 *
 * 依赖 lunar-javascript，但把这个库的怪癖全部封装在这一层，对外只暴露
 * 简单、可测试的函数。上层（recurrence / UI / Worker）不应直接 import 该库。
 *
 * 库的约定（已实测确认）：
 *   - Lunar.fromYmd(year, month, day)，month 为负数表示闰月，如 -6 = 闰六月
 *   - LunarYear.fromYear(y).getLeapMonth() 返回闰月月份，0 表示该年无闰月
 *   - LunarYear.fromYear(y).getMonthsInYear() 返回该年各月，含闰月（负 month），
 *     每项有 getMonth() / getDayCount()
 *   - 构造函数对非法日期抛异常，如「only 29 days in lunar year 2025 month 2」
 *   - Solar.fromYmd(y,m,d).getLunar() 反向转换，闰月返回负 month
 */

import { Lunar, LunarYear, Solar } from 'lunar-javascript'
import type { DayThirtyFallback, LeapMonthFallback, LunarOptions } from './types'

/** 默认回退策略：闰月按同名平月、小月无三十按廿九 */
export const DEFAULT_LUNAR_OPTIONS: LunarOptions = {
  leapMonthFallback: 'flat',
  dayThirtyFallback: 'twenty-nine',
}

export interface LunarDate {
  year: number
  /** 正数=平月，负数=闰月 */
  month: number
  day: number
}

/** 把 {year, month, day} 转成公历日期；无法转换时返回 null */
export function lunarToSolar(lunar: LunarDate): { year: number; month: number; day: number } | null {
  try {
    const l = Lunar.fromYmd(lunar.year, lunar.month, lunar.day)
    const s = l.getSolar()
    return { year: s.getYear(), month: s.getMonth(), day: s.getDay() }
  } catch {
    return null
  }
}

/** 公历转农历 */
export function solarToLunar(year: number, month: number, day: number): LunarDate | null {
  try {
    const l = Solar.fromYmd(year, month, day).getLunar()
    return { year: l.getYear(), month: l.getMonth(), day: l.getDay() }
  } catch {
    return null
  }
}

/** 该农历年的闰月月份，0 表示无闰月 */
export function getLeapMonth(year: number): number {
  return LunarYear.fromYear(year).getLeapMonth()
}

/** 该农历年指定月份的天数（29 或 30）；month 可为负表示闰月 */
export function getLunarMonthDays(year: number, month: number): number | null {
  const months = LunarYear.fromYear(year).getMonthsInYear()
  for (const m of months) {
    if (m.getMonth() === month) return m.getDayCount()
  }
  return null
}

/**
 * 该农历年的月序列（含闰月，闰月为负数），按时间顺序。
 * 例如 2025 年返回 [1,2,3,4,5,6,-6,7,8,9,10,11,12]，共 13 个月。
 *
 * 结果缓存，因为 occurrencesInRange 会反复查询同一批年份。
 */
const monthListCache = new Map<number, number[]>()

export function listLunarMonths(year: number): number[] {
  const cached = monthListCache.get(year)
  if (cached) return cached
  const list = LunarYear.fromYear(year)
    .getMonthsInYear()
    .map((m) => m.getMonth())
  monthListCache.set(year, list)
  return list
}

/**
 * 在「农历月序列」上前进 delta 个月（负数表示后退），跨越闰月与年份。
 *
 * 这是农历按月重复的正确实现方式：按真实月序推进，
 * 而不是按 1-12 的月号做算术（那样会跳过闰月）。
 *
 * @returns 目标 {year, month}；起点月份在该年不存在时返回 null
 */
export function addLunarMonths(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } | null {
  let y = year
  let months = listLunarMonths(y)
  let idx = months.indexOf(month)
  if (idx < 0) return null

  let remaining = delta
  if (remaining >= 0) {
    while (remaining > 0) {
      const leftInYear = months.length - 1 - idx
      if (remaining <= leftInYear) {
        idx += remaining
        remaining = 0
      } else {
        remaining -= leftInYear + 1
        y += 1
        months = listLunarMonths(y)
        idx = 0
      }
    }
  } else {
    while (remaining < 0) {
      if (idx + remaining >= 0) {
        idx += remaining
        remaining = 0
      } else {
        remaining += idx + 1
        y -= 1
        months = listLunarMonths(y)
        idx = months.length - 1
      }
    }
  }

  const finalMonth = months[idx]
  if (finalMonth === undefined) return null
  return { year: y, month: finalMonth }
}

/**
 * 农历中文描述，如「闰六月初一」「腊月廿九」。
 * 提供给 UI 与通知文案使用。
 */
export function formatLunarLabel(lunar: LunarDate): string {
  try {
    const l = Lunar.fromYmd(lunar.year, lunar.month, lunar.day)
    return `${l.getMonthInChinese()}月${l.getDayInChinese()}`
  } catch {
    return `${lunar.month < 0 ? '闰' : ''}${Math.abs(lunar.month)}月${lunar.day}日`
  }
}

/**
 * 把「用户设定的农历月日」解析成「某个具体农历年里的实际日期」，
 * 并应用回退策略。这是农历重复提醒的核心。
 *
 * 处理的边界情况：
 *   1. 设定闰月，但该年没有这个闰月
 *      - leapMonthFallback='flat'  → 用同名平月（民间主流做法）
 *      - leapMonthFallback='skip'  → 该年跳过，返回 null
 *   2. 设定三十，但该年该月只有 29 天
 *      - dayThirtyFallback='twenty-nine' → 按廿九算
 *      - dayThirtyFallback='next-month'  → 顺延到下月初一
 *      - dayThirtyFallback='skip'        → 该年跳过
 *
 * @returns 该农历年内的实际农历日期；若按策略跳过则返回 null
 */
export function resolveLunarInYear(
  desired: LunarDate,
  targetYear: number,
  options: LunarOptions = DEFAULT_LUNAR_OPTIONS,
): LunarDate | null {
  const leapMonth = getLeapMonth(targetYear)
  let month = desired.month

  // 情况 1：闰月不存在
  if (month < 0) {
    if (Math.abs(month) !== leapMonth) {
      if (options.leapMonthFallback === 'skip') return null
      month = Math.abs(month) // 退化为同名平月
    }
  }

  // 先确认这个月存在
  let daysInMonth = getLunarMonthDays(targetYear, month)
  if (daysInMonth === null) {
    // 闰月存在但它不是目标闰月的情况已在上面处理；这里兜底
    if (month < 0) {
      if (options.leapMonthFallback === 'skip') return null
      month = Math.abs(month)
      daysInMonth = getLunarMonthDays(targetYear, month)
    }
    if (daysInMonth === null) return null
  }

  let day = desired.day

  // 情况 2：三十不存在（小月）
  if (day > daysInMonth) {
    if (options.dayThirtyFallback === 'skip') return null
    if (options.dayThirtyFallback === 'next-month') {
      // 顺延到下月初一；跨年时进位
      const nextMonth = month + 1
      if (nextMonth > 12) return { year: targetYear + 1, month: 1, day: 1 }
      return { year: targetYear, month: nextMonth, day: 1 }
    }
    day = daysInMonth // twenty-nine：落到该月最后一天
  }

  const candidate: LunarDate = { year: targetYear, month, day }
  // 最终校验：能构造出公历日期才算有效
  return lunarToSolar(candidate) ? candidate : null
}

/** 校验一个农历日期是否合法（用户输入时使用） */
export function isValidLunarDate(lunar: LunarDate): boolean {
  return lunarToSolar(lunar) !== null
}

export type { DayThirtyFallback, LeapMonthFallback, LunarOptions }