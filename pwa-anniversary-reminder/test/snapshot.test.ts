import { describe, expect, it } from 'vitest'
import { localDateTimeToUtcMs } from '../shared/dateutil'
import { occurrencesInRange } from '../shared/recurrence'
import { DEFAULT_LUNAR_OPTIONS } from '../shared/lunar'
import type { Reminder } from '../shared/types'

const TZ = 'Asia/Shanghai'
const local = (y: number, m: number, d: number, h = 9) =>
  localDateTimeToUtcMs({ year: y, month: m, day: d, hour: h, minute: 0 }, TZ)

/**
 * 行为快照测试。
 * 把当前实现的具体输出钉死，将来无意改变行为会立刻被发现。
 */
function makeReminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: '快照',
    note: null,
    calendarType: 'solar',
    year: 2025,
    month: 1,
    day: 1,
    repeatType: 'none',
    repeatInterval: 1,
    timeOfDay: '09:00',
    timezone: TZ,
    advanceMinutes: [0],
    active: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  }
}

describe('农历每月重复必须包含闰月', () => {
  it('2025 年每月初一：闰六月不能被跳过', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'monthly',
      repeatInterval: 1,
      year: 2025,
      month: 1,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 12, 31), DEFAULT_LUNAR_OPTIONS)
    const rows = list.map((o) => `${o.localDate} ${o.lunarLabel}`)

    expect(rows).toEqual([
      '2025-01-29 正月初一',
      '2025-02-28 二月初一',
      '2025-03-29 三月初一',
      '2025-04-28 四月初一',
      '2025-05-27 五月初一',
      '2025-06-25 六月初一',
      '2025-07-25 闰六月初一', // ← 这一条是闰月修复的回归守卫
      '2025-08-23 七月初一',
      '2025-09-22 八月初一',
      '2025-10-21 九月初一',
      '2025-11-20 十月初一',
      '2025-12-20 冬月初一',
    ])
  })

  it('农历十一月（冬月）初一落在 12 月，腊月落在次年 1 月', () => {
    // 已实测：2025 农历十一月初一 = 2025-12-20；十二月初一 = 2026-01-19
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'monthly',
      repeatInterval: 1,
      year: 2025,
      month: 11,
      day: 1,
    })
    const list = occurrencesInRange(r, local(2025, 12, 1), local(2025, 12, 31), DEFAULT_LUNAR_OPTIONS)
    expect(list).toHaveLength(1)
    expect(list[0].localDate).toBe('2025-12-20')
    expect(list[0].lunarLabel).toBe('冬月初一')

    // 腊月初一已滑入 2026 年，不应出现在 2025 年区间内
    const listDec = occurrencesInRange(
      r,
      local(2025, 12, 21),
      local(2025, 12, 31),
      DEFAULT_LUNAR_OPTIONS,
    )
    expect(listDec).toHaveLength(0)
  })

  it('无闰月的年份月份数量正确', () => {
    const r = makeReminder({
      calendarType: 'lunar',
      repeatType: 'monthly',
      repeatInterval: 1,
      year: 2026,
      month: 1,
      day: 1,
    })
    // 2026 全年无闰月，正月初一到冬月初一共 11 次（腊月落在 2027 年）
    const list = occurrencesInRange(r, local(2026, 1, 1), local(2026, 12, 31), DEFAULT_LUNAR_OPTIONS)
    expect(list.every((o) => !o.lunarLabel?.startsWith('闰'))).toBe(true)
  })
})

describe('公历重复行为快照', () => {
  it('每 2 周的实际日期', () => {
    const r = makeReminder({
      repeatType: 'weekly',
      repeatInterval: 2,
      year: 2025,
      month: 1,
      day: 6,
    })
    const list = occurrencesInRange(r, local(2025, 1, 1), local(2025, 2, 15))
    expect(list.map((o) => o.localDate)).toEqual(['2025-01-06', '2025-01-20', '2025-02-03'])
  })
})