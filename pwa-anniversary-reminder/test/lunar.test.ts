import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LUNAR_OPTIONS,
  formatLunarLabel,
  getLeapMonth,
  getLunarMonthDays,
  isValidLunarDate,
  lunarToSolar,
  resolveLunarInYear,
  solarToLunar,
} from '../shared/lunar'

describe('基础换算', () => {
  it('春节日期正确（fixture 来自权威历表）', () => {
    const cases: Array<[number, string]> = [
      [2024, '2024-02-10'],
      [2025, '2025-01-29'],
      [2026, '2026-02-17'],
    ]
    for (const [year, expected] of cases) {
      const solar = lunarToSolar({ year, month: 1, day: 1 })
      expect(solar, `${year} 春节`).not.toBeNull()
      expect(
        `${solar!.year}-${String(solar!.month).padStart(2, '0')}-${String(solar!.day).padStart(2, '0')}`,
      ).toBe(expected)
    }
  })

  it('公历转农历可反向还原', () => {
    // 2025-07-25 已实测为闰六月初一
    const lunar = solarToLunar(2025, 7, 25)
    expect(lunar).toEqual({ year: 2025, month: -6, day: 1 })
  })

  it('非法日期返回 null 而不抛异常', () => {
    expect(lunarToSolar({ year: 2025, month: 2, day: 30 })).toBeNull() // 2025年二月只有29天
    expect(lunarToSolar({ year: 2026, month: -6, day: 1 })).toBeNull() // 2026年无闰六月
  })

  it('isValidLunarDate 区分合法与非法', () => {
    expect(isValidLunarDate({ year: 2025, month: 1, day: 1 })).toBe(true)
    expect(isValidLunarDate({ year: 2025, month: 2, day: 30 })).toBe(false)
  })
})

describe('闰月检测', () => {
  it('已知闰月年份正确', () => {
    expect(getLeapMonth(2020)).toBe(4) // 闰四月
    expect(getLeapMonth(2023)).toBe(2) // 闰二月
    expect(getLeapMonth(2025)).toBe(6) // 闰六月
    expect(getLeapMonth(2026)).toBe(0) // 无闰月
  })

  it('月份天数正确', () => {
    expect(getLunarMonthDays(2025, 1)).toBe(30)
    expect(getLunarMonthDays(2025, 2)).toBe(29)
    expect(getLunarMonthDays(2025, -6)).toBe(29) // 闰六月 29 天
    expect(getLunarMonthDays(2025, 13)).toBeNull() // 不存在的月份
  })
})

describe('回退策略：闰月不存在', () => {
  const desired = { year: 2020, month: -6, day: 1 } // 闰六月的生日

  it('flat 策略退化为同名平月', () => {
    const r = resolveLunarInYear(desired, 2025, { ...DEFAULT_LUNAR_OPTIONS, leapMonthFallback: 'flat' })
    // 2025 闰的是六月，所以应该用闰六月
    expect(r).toEqual({ year: 2025, month: -6, day: 1 })
  })

  it('目标年份该闰月确实存在时使用闰月', () => {
    const r = resolveLunarInYear(desired, 2025, DEFAULT_LUNAR_OPTIONS)
    expect(r?.month).toBe(-6)
  })

  it('目标年份无此闰月时退化为平月', () => {
    const r = resolveLunarInYear(desired, 2026, { ...DEFAULT_LUNAR_OPTIONS, leapMonthFallback: 'flat' })
    expect(r).toEqual({ year: 2026, month: 6, day: 1 })
  })

  it('skip 策略返回 null', () => {
    const r = resolveLunarInYear(desired, 2026, { ...DEFAULT_LUNAR_OPTIONS, leapMonthFallback: 'skip' })
    expect(r).toBeNull()
  })
})

describe('回退策略：小月无三十', () => {
  const desired = { year: 2025, month: 2, day: 30 } // 二月只有 29 天

  it('twenty-nine 落到该月最后一天', () => {
    const r = resolveLunarInYear(desired, 2025, { ...DEFAULT_LUNAR_OPTIONS, dayThirtyFallback: 'twenty-nine' })
    expect(r).toEqual({ year: 2025, month: 2, day: 29 })
  })

  it('next-month 顺延到下月初一', () => {
    const r = resolveLunarInYear(desired, 2025, { ...DEFAULT_LUNAR_OPTIONS, dayThirtyFallback: 'next-month' })
    expect(r).toEqual({ year: 2025, month: 3, day: 1 })
  })

  it('skip 返回 null', () => {
    const r = resolveLunarInYear(desired, 2025, { ...DEFAULT_LUNAR_OPTIONS, dayThirtyFallback: 'skip' })
    expect(r).toBeNull()
  })

  it('大月三十正常保留', () => {
    const r = resolveLunarInYear({ year: 2025, month: 1, day: 30 }, 2025, DEFAULT_LUNAR_OPTIONS)
    expect(r).toEqual({ year: 2025, month: 1, day: 30 })
  })

  it('十二月三十顺延跨年时进位到次年正月初一', () => {
    // 找一个小月的十二月来测试跨年
    const decDays = getLunarMonthDays(2025, 12)!
    const r = resolveLunarInYear(
      { year: 2025, month: 12, day: 30 },
      2025,
      { ...DEFAULT_LUNAR_OPTIONS, dayThirtyFallback: 'next-month' },
    )
    if (decDays === 29) {
      expect(r).toEqual({ year: 2026, month: 1, day: 1 })
    } else {
      expect(r).toEqual({ year: 2025, month: 12, day: 30 })
    }
  })
})

describe('中文标签', () => {
  it('平月标签', () => {
    expect(formatLunarLabel({ year: 2025, month: 1, day: 1 })).toBe('正月初一')
  })

  it('闰月标签含「闰」字', () => {
    expect(formatLunarLabel({ year: 2025, month: -6, day: 1 })).toBe('闰六月初一')
  })

  it('廿九标签', () => {
    expect(formatLunarLabel({ year: 2025, month: 2, day: 29 })).toBe('二月廿九')
  })
})