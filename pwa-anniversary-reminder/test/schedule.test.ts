import { describe, expect, it } from 'vitest'
import { localDateTimeToUtcMs } from '../shared/dateutil'
import {
  formatAdvanceLabel,
  materializeNotifications,
  normalizeAdvances,
  notificationKey,
  refillHorizonMs,
} from '../shared/schedule'
import type { Reminder } from '../shared/types'

const TZ = 'Asia/Shanghai'
const local = (y: number, m: number, d: number, h = 9, min = 0) =>
  localDateTimeToUtcMs({ year: y, month: m, day: d, hour: h, minute: min }, TZ)

function makeReminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: '测试',
    note: null,
    calendarType: 'solar',
    year: 2025,
    month: 6,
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

describe('normalizeAdvances', () => {
  it('空数组视为当天准时', () => {
    expect(normalizeAdvances([])).toEqual([0])
  })

  it('去重并按升序排列', () => {
    expect(normalizeAdvances([1440, 0, 4320, 1440])).toEqual([0, 1440, 4320])
  })

  it('过滤负值与非数字', () => {
    expect(normalizeAdvances([-5, 0, Number.NaN, 60])).toEqual([0, 60])
  })

  it('浮点分钟取整', () => {
    expect(normalizeAdvances([59.6])).toEqual([60])
  })
})

describe('materializeNotifications', () => {
  it('单次提醒 + 三档提前量生成三条通知', () => {
    const r = makeReminder({ advanceMinutes: [0, 1440, 4320] })
    const now = local(2025, 5, 1)
    const list = materializeNotifications(r, now, local(2025, 7, 1))

    expect(list.map((n) => n.advanceMinutes)).toEqual([4320, 1440, 0]) // 按触发时间升序
    const advance3d = list.find((n) => n.advanceMinutes === 4320)!
    expect(advance3d.fireAtMs).toBe(local(2025, 5, 29)) // 6/1 减 3 天
    const advance1d = list.find((n) => n.advanceMinutes === 1440)!
    expect(advance1d.fireAtMs).toBe(local(2025, 5, 31))
    const onTime = list.find((n) => n.advanceMinutes === 0)!
    expect(onTime.fireAtMs).toBe(local(2025, 6, 1))
  })

  it('所有通知指向同一次发生', () => {
    const r = makeReminder({ advanceMinutes: [0, 1440, 4320] })
    const list = materializeNotifications(r, local(2025, 5, 1), local(2025, 7, 1))
    const occSet = new Set(list.map((n) => n.occurrenceAtMs))
    expect(occSet.size).toBe(1)
    expect([...occSet][0]).toBe(local(2025, 6, 1))
  })

  it('重复提醒的多此发生各自展开', () => {
    const r = makeReminder({
      repeatType: 'daily',
      repeatInterval: 1,
      advanceMinutes: [0, 1440],
    })
    const list = materializeNotifications(r, local(2025, 6, 1), local(2025, 6, 3))
    // 3 天 × 2 档 = 6 条
    expect(list).toHaveLength(6)
  })

  it('只返回 fireAt 落在区间内的通知', () => {
    const r = makeReminder({ advanceMinutes: [0, 1440, 4320] })
    // 区间只覆盖 5/31，应只返回提前 1 天那条
    const list = materializeNotifications(r, local(2025, 5, 31), local(2025, 5, 31, 23, 59))
    expect(list).toHaveLength(1)
    expect(list[0].advanceMinutes).toBe(1440)
  })

  it('提前量跨月边界不漏（发生时刻在区间外但通知在区间内）', () => {
    const r = makeReminder({ advanceMinutes: [4320] }) // 提前 3 天
    // 区间结束于 5/30，发生 6/1 在区间外，但 5/29 的通知应被包含
    const list = materializeNotifications(r, local(2025, 5, 1), local(2025, 5, 30))
    expect(list).toHaveLength(1)
    expect(list[0].fireAtMs).toBe(local(2025, 5, 29))
  })

  it('未激活返回空', () => {
    const r = makeReminder({ active: false, advanceMinutes: [0, 1440] })
    expect(materializeNotifications(r, local(2025, 1, 1), local(2026, 1, 1))).toHaveLength(0)
  })

  it('数量上限生效', () => {
    const r = makeReminder({
      repeatType: 'daily',
      repeatInterval: 1,
      advanceMinutes: [0],
    })
    const list = materializeNotifications(r, local(2025, 1, 1), local(2027, 1, 1))
    expect(list.length).toBeLessThanOrEqual(200)
  })
})

describe('幂等键', () => {
  it('同一发生同一档位键相同', () => {
    const r = makeReminder({ advanceMinutes: [0, 1440] })
    const a = materializeNotifications(r, local(2025, 1, 1), local(2025, 12, 31))
    const b = materializeNotifications(r, local(2025, 1, 1), local(2025, 12, 31))
    expect(a.map(notificationKey).sort()).toEqual(b.map(notificationKey).sort())
  })

  it('不同档位键不同', () => {
    const r = makeReminder({ advanceMinutes: [0, 1440] })
    const list = materializeNotifications(r, local(2025, 1, 1), local(2025, 12, 31))
    const keys = new Set(list.map(notificationKey))
    expect(keys.size).toBe(2)
  })
})

describe('refillHorizonMs', () => {
  it('窗口要覆盖最大提前量', () => {
    const now = local(2025, 1, 1)
    const r = makeReminder({ advanceMinutes: [0, 4320] }) // 提前 3 天
    const horizon = refillHorizonMs(now, r, 45)
    // 45 天 + 3 天 = 48 天
    expect(horizon).toBe(now + 48 * 86400000)
  })

  it('无提前量时就是 refillDays', () => {
    const now = local(2025, 1, 1)
    const r = makeReminder({ advanceMinutes: [0] })
    expect(refillHorizonMs(now, r, 45)).toBe(now + 45 * 86400000)
  })
})

describe('提前量文案', () => {
  it('当天', () => {
    expect(formatAdvanceLabel(0)).toBe('就是今天')
  })

  it('按天', () => {
    expect(formatAdvanceLabel(1440)).toBe('还有 1 天')
    expect(formatAdvanceLabel(4320)).toBe('还有 3 天')
  })

  it('按小时', () => {
    expect(formatAdvanceLabel(120)).toBe('还有 2 小时')
  })

  it('按分钟', () => {
    expect(formatAdvanceLabel(30)).toBe('还有 30 分钟')
  })
})