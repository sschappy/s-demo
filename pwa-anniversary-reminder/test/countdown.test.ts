import { describe, expect, it } from 'vitest'
import { localDateTimeToUtcMs } from '../shared/dateutil'
import { calendarDaysBetween } from '../functions/api/_lib/reminder-view'
import { formatCountdown } from '../src/format'

const TZ = 'Asia/Shanghai'
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  localDateTimeToUtcMs({ year: y, month: m, day: d, hour: h, minute: min }, TZ)

describe('calendarDaysBetween —— 按日历日算天数差', () => {
  it('同一天相隔 5 分钟 → 0 天', () => {
    expect(calendarDaysBetween(at(2026, 11, 27, 15, 0), at(2026, 11, 27, 15, 5), TZ)).toBe(0)
  })

  it('同一天相隔 8 小时 → 0 天（这是原来的 bug）', () => {
    expect(calendarDaysBetween(at(2026, 11, 27, 15, 0), at(2026, 11, 27, 23, 0), TZ)).toBe(0)
  })

  it('今天 23:59 → 明天 00:01 只差 2 分钟，但跨日 → 1 天', () => {
    expect(calendarDaysBetween(at(2026, 11, 27, 23, 59), at(2026, 11, 28, 0, 1), TZ)).toBe(1)
  })

  it('正常跨一天 → 1 天', () => {
    expect(calendarDaysBetween(at(2026, 11, 27, 15, 0), at(2026, 11, 28, 9, 0), TZ)).toBe(1)
  })

  it('跨月 → 正确', () => {
    expect(calendarDaysBetween(at(2026, 11, 30, 10, 0), at(2026, 12, 2, 10, 0), TZ)).toBe(2)
  })

  it('跨年 → 正确', () => {
    expect(calendarDaysBetween(at(2026, 12, 31, 10, 0), at(2027, 1, 1, 10, 0), TZ)).toBe(1)
  })

  it('相隔 69 天 → 精确 69', () => {
    expect(calendarDaysBetween(at(2026, 11, 27, 15, 0), at(2027, 2, 4, 9, 0), TZ)).toBe(69)
  })

  it('使用提醒自己的时区，不是 UTC', () => {
    // UTC 2026-11-27 16:00 = 北京 2026-11-28 00:00
    const utcLate = Date.UTC(2026, 10, 27, 16, 0)
    const utcNow = Date.UTC(2026, 10, 27, 7, 0) // 北京 15:00
    expect(calendarDaysBetween(utcNow, utcLate, TZ)).toBe(1)
    // 同样两个时刻按 UTC 算则是同一天
    expect(calendarDaysBetween(utcNow, utcLate, 'UTC')).toBe(0)
  })
})

describe('formatCountdown —— 倒计时文案', () => {
  it('5 分钟后不再是「明天」', () => {
    expect(formatCountdown(0, 5)).toBe('5 分钟后')
  })

  it('1 分钟内显示「马上」', () => {
    expect(formatCountdown(0, 0)).toBe('马上')
    expect(formatCountdown(0, 1)).toBe('马上')
  })

  it('今天 3 小时后', () => {
    expect(formatCountdown(0, 180)).toBe('今天 3 小时后')
  })

  it('今天剩下的时间太多时只说「今天」', () => {
    // 与 countdownParts 保持同一措辞：12 小时以上不再报具体小时数
    expect(formatCountdown(0, 13 * 60)).toBe('今天')
  })

  it('明天 / 后天', () => {
    expect(formatCountdown(1, 100)).toBe('明天')
    expect(formatCountdown(2, 100)).toBe('后天')
  })

  it('数天后', () => {
    expect(formatCountdown(5, 100)).toBe('还有 5 天')
    expect(formatCountdown(29, 100)).toBe('还有 29 天')
  })

  it('数月后', () => {
    expect(formatCountdown(69, 100)).toBe('还有 2 个月')
    expect(formatCountdown(364, 100)).toBe('还有 12 个月')
  })

  it('数年后', () => {
    expect(formatCountdown(400, 100)).toBe('还有 1 年')
    expect(formatCountdown(800, 100)).toBe('还有 2 年')
  })

  it('已过期', () => {
    expect(formatCountdown(-3, 0)).toBe('已过 3 天')
  })
})

describe('回归：用户报告的场景', () => {
  it('15:14 创建、15:20 提醒，应显示分钟数而非「明天」', () => {
    const nowMs = at(2026, 11, 27, 15, 14)
    const fireMs = at(2026, 11, 27, 15, 20)
    const daysLeft = calendarDaysBetween(nowMs, fireMs, TZ)
    const inMinutes = Math.round((fireMs - nowMs) / 60000)
    expect(daysLeft).toBe(0)
    expect(formatCountdown(daysLeft, inMinutes)).toBe('6 分钟后')
  })
})