import { describe, expect, it } from 'vitest'
import { nextOccurrence } from '../shared/recurrence'
import type { Reminder } from '../shared/types'

const TZ = 'Asia/Shanghai'

function make(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: 't',
    note: null,
    calendarType: 'solar',
    year: 2020,
    month: 5,
    day: 20,
    repeatType: 'yearly',
    repeatInterval: 1,
    timeOfDay: '09:00',
    timezone: TZ,
    advanceMinutes: [0],
    active: true,
    createdAt: '2020-01-01T00:00:00.000Z',
    updatedAt: '2020-01-01T00:00:00.000Z',
    ...over,
  }
}

describe('nextOccurrence 性能与终止性', () => {
  it('公历每年重复能在有限步数内返回', () => {
    const t0 = Date.now()
    const r = nextOccurrence(make(), Date.now())
    const ms = Date.now() - t0
    expect(r).not.toBeNull()
    expect(ms).toBeLessThan(1000)
  })

  it('农历每年重复能在有限步数内返回', () => {
    const t0 = Date.now()
    const r = nextOccurrence(
      make({ calendarType: 'lunar', year: 1990, month: 1, day: 1 }),
      Date.now(),
    )
    const ms = Date.now() - t0
    expect(r).not.toBeNull()
    expect(ms).toBeLessThan(2000)
  })

  it('闰月农历每年重复能返回', () => {
    const t0 = Date.now()
    const r = nextOccurrence(
      make({ calendarType: 'lunar', year: 2020, month: -4, day: 1 }),
      Date.now(),
    )
    const ms = Date.now() - t0
    expect(ms).toBeLessThan(3000)
    // 闰四月不是每年都有，可能为 null，但不能卡死
  })

  it('农历每月重复能返回', () => {
    const t0 = Date.now()
    const r = nextOccurrence(
      make({ calendarType: 'lunar', repeatType: 'monthly', repeatInterval: 1 }),
      Date.now(),
    )
    const ms = Date.now() - t0
    expect(r).not.toBeNull()
    expect(ms).toBeLessThan(2000)
  })
})