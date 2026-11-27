import { describe, expect, it } from 'vitest'
import { toReminder, validateReminderInput } from '../shared/reminder-input'

function valid(over: Record<string, unknown> = {}) {
  return {
    title: '妈妈生日',
    calendarType: 'solar',
    year: 1990,
    month: 5,
    day: 20,
    repeatType: 'yearly',
    repeatInterval: 1,
    timeOfDay: '09:00',
    timezone: 'Asia/Shanghai',
    advanceMinutes: [0, 1440],
    ...over,
  }
}

describe('validateReminderInput', () => {
  it('接受一条合法输入并原样保留字段', () => {
    const r = validateReminderInput(valid())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.title).toBe('妈妈生日')
    expect(r.value.advanceMinutes).toEqual([0, 1440])
    expect(r.value.active).toBe(true)
  })

  it('title 为空或全空白时拒绝', () => {
    for (const title of ['', '   ', null, undefined, 123]) {
      const r = validateReminderInput(valid({ title }))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.field).toBe('title')
    }
  })

  it('title 过长时拒绝', () => {
    const r = validateReminderInput(valid({ title: 'x'.repeat(101) }))
    expect(r.ok).toBe(false)
  })

  it('note 空串规整为 null', () => {
    const r = validateReminderInput(valid({ note: '   ' }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.note).toBeNull()
  })

  it('calendarType 只接受 solar / lunar', () => {
    const r = validateReminderInput(valid({ calendarType: 'julian' }))
    expect(r.ok).toBe(false)
  })

  it('公历拒绝不存在的日期（2月30日）', () => {
    const r = validateReminderInput(valid({ month: 2, day: 30 }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.field).toBe('day')
  })

  it('公历接受闰年 2月29日', () => {
    const r = validateReminderInput(valid({ year: 2024, month: 2, day: 29 }))
    expect(r.ok).toBe(true)
  })

  it('公历拒绝平年 2月29日', () => {
    const r = validateReminderInput(valid({ year: 2023, month: 2, day: 29 }))
    expect(r.ok).toBe(false)
  })

  it('农历接受闰月的负月份表示', () => {
    // 2020 年闰四月
    const r = validateReminderInput(
      valid({ calendarType: 'lunar', year: 2020, month: -4, day: 1 }),
    )
    expect(r.ok).toBe(true)
  })

  it('农历拒绝不存在的闰月', () => {
    // 2024 年没有闰月
    const r = validateReminderInput(
      valid({ calendarType: 'lunar', year: 2024, month: -4, day: 1 }),
    )
    expect(r.ok).toBe(false)
  })

  it('农历拒绝 0 月', () => {
    const r = validateReminderInput(valid({ calendarType: 'lunar', month: 0 }))
    expect(r.ok).toBe(false)
  })

  it('农历拒绝三十超出当年该月天数', () => {
    // 农历小月没有三十，用 skip 策略时该日期不存在
    const r = validateReminderInput(
      valid({ calendarType: 'lunar', year: 2025, month: 1, day: 31 }),
    )
    expect(r.ok).toBe(false)
  })

  it('repeatType 非法时拒绝', () => {
    const r = validateReminderInput(valid({ repeatType: 'hourly' }))
    expect(r.ok).toBe(false)
  })

  it('repeatInterval 默认 1', () => {
    const r = validateReminderInput(valid({ repeatInterval: undefined }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.repeatInterval).toBe(1)
  })

  it('repeatInterval 小于 1 时拒绝', () => {
    const r = validateReminderInput(valid({ repeatInterval: 0 }))
    expect(r.ok).toBe(false)
  })

  it('timeOfDay 格式错误时拒绝', () => {
    // 注意 '9:00' 是合法的——parseTimeOfDay 允许 1 位小时，
    // 用户手输 "9:00" 时不该报错。UI 侧会在保存前补成两位。
    for (const t of ['25:00', '09:60', '', 'abc', '9', '09:5']) {
      const r = validateReminderInput(valid({ timeOfDay: t }))
      expect(r.ok).toBe(false)
    }
  })

  it('timeOfDay 接受一位小时', () => {
    const r = validateReminderInput(valid({ timeOfDay: '9:00' }))
    expect(r.ok).toBe(true)
  })

  it('timeOfDay 接受合法值', () => {
    for (const t of ['00:00', '09:05', '23:59']) {
      const r = validateReminderInput(valid({ timeOfDay: t }))
      expect(r.ok).toBe(true)
    }
  })

  it('时区非法时拒绝', () => {
    const r = validateReminderInput(valid({ timezone: 'Mars/Olympus' }))
    expect(r.ok).toBe(false)
  })

  it('时区缺省补 Asia/Shanghai', () => {
    const r = validateReminderInput(valid({ timezone: undefined }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.timezone).toBe('Asia/Shanghai')
  })

  it('advanceMinutes 去重并升序', () => {
    const r = validateReminderInput(valid({ advanceMinutes: [1440, 0, 1440, 60] }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.advanceMinutes).toEqual([0, 60, 1440])
  })

  it('advanceMinutes 空数组规整为 [0]', () => {
    const r = validateReminderInput(valid({ advanceMinutes: [] }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.advanceMinutes).toEqual([0])
  })

  it('advanceMinutes 过滤负值与非数字', () => {
    const r = validateReminderInput(valid({ advanceMinutes: [-5, 0, 'x', 1440] }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.advanceMinutes).toEqual([0, 1440])
  })

  it('advanceMinutes 超过一年时拒绝', () => {
    const r = validateReminderInput(valid({ advanceMinutes: [366 * 1440] }))
    expect(r.ok).toBe(false)
  })

  it('advanceMinutes 档位过多时拒绝', () => {
    const many = Array.from({ length: 11 }, (_, i) => i * 60)
    const r = validateReminderInput(valid({ advanceMinutes: many }))
    expect(r.ok).toBe(false)
  })

  it('advanceMinutes 不是数组时拒绝', () => {
    const r = validateReminderInput(valid({ advanceMinutes: '60' }))
    expect(r.ok).toBe(false)
  })

  it('active 缺省为 true', () => {
    const r = validateReminderInput(valid({ active: undefined }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.active).toBe(true)
  })

  it('非对象输入被拒绝', () => {
    for (const bad of [null, undefined, 'str', 42, []]) {
      const r = validateReminderInput(bad)
      expect(r.ok).toBe(false)
    }
  })
})

describe('toReminder', () => {
  it('补上 id 与时间戳', () => {
    const r = validateReminderInput(valid())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const rem = toReminder(r.value, 'abc', '2026-01-01T00:00:00.000Z')
    expect(rem.id).toBe('abc')
    expect(rem.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(rem.updatedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(rem.title).toBe('妈妈生日')
  })

  it('可分别指定 createdAt 与 updatedAt', () => {
    const r = validateReminderInput(valid())
    if (!r.ok) return
    const rem = toReminder(r.value, 'x', '2026-02-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    expect(rem.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(rem.updatedAt).toBe('2026-02-02T00:00:00.000Z')
  })
})