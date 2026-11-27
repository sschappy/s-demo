import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  addYears,
  compareDate,
  daysInMonth,
  formatDate,
  getTimezoneOffsetMinutes,
  isLeapYear,
  isValidTimezone,
  localDateTimeToUtcMs,
  parseDate,
  parseTimeOfDay,
  utcMsToLocalDateTime,
} from '../shared/dateutil'

describe('公历基础', () => {
  it('闰年判断', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2025)).toBe(false)
    expect(isLeapYear(2000)).toBe(true) // 能被 400 整除
    expect(isLeapYear(1900)).toBe(false) // 能被 100 但不能被 400
  })

  it('月份天数', () => {
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2025, 2)).toBe(28)
    expect(daysInMonth(2025, 4)).toBe(30)
    expect(daysInMonth(2025, 1)).toBe(31)
  })

  it('日期格式化与解析往返', () => {
    const d = { year: 2025, month: 2, day: 9 }
    expect(formatDate(d)).toBe('2025-02-09')
    expect(parseDate('2025-02-09')).toEqual(d)
  })

  it('解析非法日期返回 null', () => {
    expect(parseDate('2025-02-30')).toBeNull()
    expect(parseDate('2025-13-01')).toBeNull()
    expect(parseDate('2025-2-9')).toBeNull() // 必须补零
    expect(parseDate('abc')).toBeNull()
  })
})

describe('日期算术', () => {
  it('加天数跨月', () => {
    expect(addDays({ year: 2025, month: 1, day: 31 }, 1)).toEqual({ year: 2025, month: 2, day: 1 })
  })

  it('加天数跨年', () => {
    expect(addDays({ year: 2025, month: 12, day: 31 }, 1)).toEqual({ year: 2026, month: 1, day: 1 })
  })

  it('加月份时日期钳到月末', () => {
    expect(addMonths({ year: 2025, month: 1, day: 31 }, 1)).toEqual({ year: 2025, month: 2, day: 28 })
    expect(addMonths({ year: 2024, month: 1, day: 31 }, 1)).toEqual({ year: 2024, month: 2, day: 29 })
  })

  it('加月份跨年', () => {
    expect(addMonths({ year: 2025, month: 12, day: 15 }, 1)).toEqual({ year: 2026, month: 1, day: 15 })
    expect(addMonths({ year: 2025, month: 1, day: 15 }, -1)).toEqual({ year: 2024, month: 12, day: 15 })
  })

  it('加年份时 2-29 在平年钳到 2-28', () => {
    expect(addYears({ year: 2024, month: 2, day: 29 }, 1)).toEqual({ year: 2025, month: 2, day: 28 })
    expect(addYears({ year: 2024, month: 2, day: 29 }, 4)).toEqual({ year: 2028, month: 2, day: 29 })
  })

  it('日期比较', () => {
    expect(compareDate({ year: 2025, month: 1, day: 1 }, { year: 2025, month: 1, day: 2 })).toBe(-1)
    expect(compareDate({ year: 2025, month: 2, day: 1 }, { year: 2025, month: 1, day: 2 })).toBe(1)
    expect(compareDate({ year: 2025, month: 1, day: 1 }, { year: 2025, month: 1, day: 1 })).toBe(0)
  })
})

describe('时间解析', () => {
  it('合法时间', () => {
    expect(parseTimeOfDay('09:00')).toEqual({ hour: 9, minute: 0 })
    expect(parseTimeOfDay('23:59')).toEqual({ hour: 23, minute: 59 })
    expect(parseTimeOfDay('0:05')).toEqual({ hour: 0, minute: 5 })
  })

  it('非法时间返回 null', () => {
    expect(parseTimeOfDay('24:00')).toBeNull()
    expect(parseTimeOfDay('09:60')).toBeNull()
    expect(parseTimeOfDay('9')).toBeNull()
  })
})

describe('时区换算（北京时间 UTC+8，无夏令时）', () => {
  const TZ = 'Asia/Shanghai'

  it('偏移量正确', () => {
    const utcMs = Date.UTC(2025, 0, 1, 0, 0, 0)
    expect(getTimezoneOffsetMinutes(utcMs, TZ)).toBe(480)
  })

  it('本地日期转 UTC', () => {
    // 北京时间 2025-01-01 09:00 = UTC 2025-01-01 01:00
    const utcMs = localDateTimeToUtcMs({ year: 2025, month: 1, day: 1, hour: 9, minute: 0 }, TZ)
    expect(utcMs).toBe(Date.UTC(2025, 0, 1, 1, 0, 0))
  })

  it('凌晨时间不跨错日期', () => {
    // 北京时间 2025-01-01 07:00 = UTC 2024-12-31 23:00
    const utcMs = localDateTimeToUtcMs({ year: 2025, month: 1, day: 1, hour: 7, minute: 0 }, TZ)
    expect(utcMs).toBe(Date.UTC(2024, 11, 31, 23, 0, 0))
  })

  it('UTC 转本地日期时间', () => {
    const utcMs = Date.UTC(2025, 0, 1, 1, 0, 0)
    expect(utcMsToLocalDateTime(utcMs, TZ)).toEqual({
      year: 2025,
      month: 1,
      day: 1,
      hour: 9,
      minute: 0,
    })
  })

  it('往返换算保持一致（全年逐月抽样）', () => {
    for (let month = 1; month <= 12; month++) {
      for (const hour of [0, 6, 12, 18, 23]) {
        const dt = { year: 2025, month, day: 15, hour, minute: 30 }
        const utcMs = localDateTimeToUtcMs(dt, TZ)
        expect(utcMsToLocalDateTime(utcMs, TZ), `${month}月${hour}时`).toEqual(dt)
      }
    }
  })
})

describe('历史夏令时（中国 1986-1991 年实行过 DST）', () => {
  const TZ = 'Asia/Shanghai'

  it('1990 年 7 月偏移为 +9（夏令时）', () => {
    const utcMs = Date.UTC(1990, 6, 1, 0, 0, 0)
    expect(getTimezoneOffsetMinutes(utcMs, TZ)).toBe(540)
  })

  it('1990 年 1 月偏移为 +8（标准时）', () => {
    const utcMs = Date.UTC(1990, 0, 1, 0, 0, 0)
    expect(getTimezoneOffsetMinutes(utcMs, TZ)).toBe(480)
  })

  it('夏令时期间的本地时间换算正确', () => {
    // 1990-07-01 09:00 北京时间（DST，UTC+9）= UTC 1990-07-01 00:00
    const utcMs = localDateTimeToUtcMs({ year: 1990, month: 7, day: 1, hour: 9, minute: 0 }, TZ)
    expect(utcMs).toBe(Date.UTC(1990, 6, 1, 0, 0, 0))
  })
})

describe('时区有效性校验', () => {
  it('合法时区', () => {
    expect(isValidTimezone('Asia/Shanghai')).toBe(true)
    expect(isValidTimezone('UTC')).toBe(true)
  })

  it('非法时区', () => {
    expect(isValidTimezone('Not/AZone')).toBe(false)
  })
})