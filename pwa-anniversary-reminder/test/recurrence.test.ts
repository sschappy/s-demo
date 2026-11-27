import { describe, expect, it } from 'vitest'
import { localDateTimeToUtcMs } from '../shared/dateutil'
import { nextOccurrence, occurrencesInRange } from '../shared/recurrence'
import { DEFAULT_LUNAR_OPTIONS } from '../shared/lunar'
import type { Reminder, RepeatType } from '../shared/types'

const TZ = 'Asia/Shanghai'

function makeReminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: '测试',
    note: null,
    calendarType: 'solar',
    year: 2025,
    month: 1,
    day: 1,
    repeatType: 'none' as RepeatType,
    repeatInterval: 1,
    timeOfDay: '09:00',
    timezone: TZ,
    advanceMinutes: [0],
    active: true,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...over,
  }
}

/** 便捷构造 UTC 毫秒 */
function utc(y: number, m: number, d: number, h = 0, min = 0): number {
  return Date.UTC(y, m - 1, d, h, min, 0)
}

/** 便捷：把本地日期时间转 UTC 毫秒 */
function local(y: number, m: number, d: number, h = 9, min = 0): number {
  return localDateTimeToUtcMs({ year: y, month: m, day: d, hour: h, minute: min }, TZ)
}

describe('一次性提醒', () => {
  it('只产生一次', () => {
    const r = makeReminder({ repeatType: 'none', year: 2025, month: 6, day: 1 })
    const list = occurrencesInRange(r, utc(2020, 1, 1), utc(2030, 1, 1))
    expect(list).toHaveLength(1)
    expect(list[0].localDate).toBe('2025-06-01')
    expect(list[0].occurrenceAtMs).toBe(local(2025, 6, 1, 9, 0))
  })

  it('区间在事件之后则为空', () => {
    const r = makeReminder({ repeatType: 'none', year: 2020, month: 6, day: 1 })
    const list = occurrencesInRange(r, utc(2025, 1, 1), utc(2030, 1, 1))
    expect(list).toHaveLength(0)
  })
})

describe('每 N 天', () => {
  it('间隔 3 天，区间 10 天', () => {
    const r = makeReminder({
      repeatType: 'daily',
      repeatInterval: 3,
      year: 2025,
      month: 1,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 1, 11))
    expect(list.map((o) => o.localDate)).toEqual([
      '2025-01-01',
      '2025-01-04',
      '2025-01-07',
      '2025-01-10',
    ])
  })

  it('区间起点在未来时也能正确定位', () => {
    const r = makeReminder({
      repeatType: 'daily',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 1,
    })
    // 只查 2025-06-01 到 06-03
    const list = occurrencesInRange(r, local(2025, 6, 1), local(2025, 6, 3))
    expect(list.map((o) => o.localDate)).toEqual(['2025-06-01', '2025-06-02', '2025-06-03'])
  })
})

describe('每 N 周', () => {
  it('每 2 周，检查星期几保持一致', () => {
    const r = makeReminder({
      repeatType: 'weekly',
      repeatInterval: 2,
      year: 2025,
      month: 1,
      day: 6, // 周一
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 2, 1))
    expect(list.map((o) => o.localDate)).toEqual([
      '2025-01-06',
      '2025-01-20',
      '2025-02-03', // 落在区间外，不应出现
    ].filter((d) => d !== '2025-02-03'))
  })

  it('每次都是同一星期几', () => {
    const r = makeReminder({
      repeatType: 'weekly',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 6,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 3, 1))
    for (const o of list) {
      const [y, m, d] = o.localDate.split('-').map(Number)
      expect(new Date(Date.UTC(y, m - 1, d)).getUTCDay(), o.localDate).toBe(1) // 周一
    }
  })
})

describe('每 N 月（公历）', () => {
  it('1 月 31 日每月重复，短月自动钳到月末', () => {
    const r = makeReminder({
      repeatType: 'monthly',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 31,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 5, 1))
    expect(list.map((o) => o.localDate)).toEqual([
      '2025-01-31',
      '2025-02-28', // 2 月无 31 日
      '2025-03-31',
      '2025-04-30', // 4 月只有 30 天
    ])
  })
})

describe('每 N 年（公历）', () => {
  it('2 月 29 日周年，平年落到 2 月 28 日', () => {
    const r = makeReminder({
      repeatType: 'yearly',
      repeatInterval: 1,
      year: 2024,
      month: 2,
      day: 29,
    })
    const list = occurrencesInRange(r, local(2024, 1, 1), local(2028, 12, 31))
    expect(list.map((o) => o.localDate)).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ])
  })
})

describe('农历每年重复', () => {
  it('正月初一（春节）逐年变化', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'yearly',
      repeatInterval: 1,
      year: 2024,
      month: 1,
      day: 1,
      timeOfDay: '08:00',
    })
    const list = occurrencesInRange(
      r,
      local(2024, 1, 1),
      local(2026, 12, 31),
      DEFAULT_LUNAR_OPTIONS,
    )
    const dates = list.map((o) => o.localDate)
    expect(dates).toContain('2024-02-10') // 2024 春节
    expect(dates).toContain('2025-01-29') // 2025 春节
    expect(dates).toContain('2026-02-17') // 2026 春节
  })

  it('农历标签正确', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'yearly',
      year: 2025,
      month: 1,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 12, 31))
    expect(list[0].lunarLabel).toBe('正月初一')
  })

  it('闰月生日：有闰月年份用闰月，无闰月年份退化', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'yearly',
      repeatInterval: 1,
      year: 2025,
      month: -6, // 闰六月初一
      day: 1,
    })
    // 2025 有闰六月；2026 无闰月，按默认 flat 策略退化为六月
    const list2025 = occurrencesInRange(r, local(2025, 1, 1), local(2025, 12, 31))
    expect(list2025).toHaveLength(1)
    expect(list2025[0].localDate).toBe('2025-07-25') // 实测的闰六月初一
    expect(list2025[0].lunarLabel).toBe('闰六月初一')

    const list2026 = occurrencesInRange(r, local(2026, 1, 1), local(2026, 12, 31))
    expect(list2026).toHaveLength(1)
    expect(list2026[0].lunarLabel).toBe('六月初一') // 退化为平月
  })
})

describe('农历每月重复', () => {
  it('每月初一，连续三个月', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'monthly',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 5, 1))
    expect(list.length).toBeGreaterThanOrEqual(3)
    for (const o of list.slice(0, 3)) {
      expect(o.lunarLabel).toContain('初一')
    }
  })
})

describe('农历每日/每周等价于公历', () => {
  it('农历每日重复按天推进', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'daily',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 2, 10), local(2025, 2, 12))
    expect(list.map((o) => o.localDate)).toEqual(['2025-02-10', '2025-02-11', '2025-02-12'])
  })
})

describe('nextOccurrence', () => {
  it('返回严格晚于给定时刻的下一次', () => {
    const r = makeReminder({
      repeatType: 'daily',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 1,
      timeOfDay: '09:00',
    })
    // 2025-06-05 09:00 之后 → 下一次是 06-06 09:00
    const after = local(2025, 6, 5, 9, 0)
    const next = nextOccurrence(r, after)
    expect(next?.localDate).toBe('2025-06-06')
  })

  it('一次性提醒过期后返回 null', () => {
    const r = makeReminder({ repeatType: 'none', year: 2020, month: 1, day: 1 })
    expect(nextOccurrence(r, local(2025, 1, 1))).toBeNull()
  })

  it('农历年度提醒返回下一次春节', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'yearly',
      repeatInterval: 1,
      year: 2024,
      month: 1,
      day: 1,
      timeOfDay: '08:00',
    })
    const next = nextOccurrence(r, local(2024, 3, 1))
    expect(next?.localDate).toBe('2025-01-29') // 2025 春节
  })
})

describe('边界与防护', () => {
  it('未激活的提醒不产生任何发生', () => {
    const r = makeReminder({ active: false, repeatType: 'daily' })
    expect(occurrencesInRange(r, utc(2025, 1, 1), utc(2026, 1, 1))).toHaveLength(0)
  })

  it('非法时间格式返回空', () => {
    const r = makeReminder({ timeOfDay: '25:00', repeatType: 'daily' })
    expect(occurrencesInRange(r, utc(2025, 1, 1), utc(2026, 1, 1))).toHaveLength(0)
  })

  it('非法起始农历日期返回空', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      year: 2025,
      month: 2,
      day: 30, // 不存在
      repeatType: 'yearly',
    })
    expect(occurrencesInRange(r, utc(2025, 1, 1), utc(2026, 1, 1))).toHaveLength(0)
  })

  it('区间反向返回空', () => {
    const r = makeReminder({ repeatType: 'daily' })
    expect(occurrencesInRange(r, utc(2026, 1, 1), utc(2025, 1, 1))).toHaveLength(0)
  })

  it('maxCount 限制结果数量', () => {
    const r = makeReminder({ repeatType: 'daily', repeatInterval: 1 })
    const list = occurrencesInRange(r, utc(2025, 1, 1), utc(2035, 1, 1), DEFAULT_LUNAR_OPTIONS, 10)
    expect(list).toHaveLength(10)
  })
})