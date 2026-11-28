/**
 * 提醒输入的校验与规整。
 *
 * 前后端共用：后端用它拦截非法输入，前端用它给即时反馈。
 * 纯函数，无 I/O，便于把边界条件测透。
 */

import { parseTimeOfDay, isValidTimezone } from './dateutil'
import { isValidLunarDate } from './lunar'
import type { CalendarType, Reminder, RepeatType } from './types'

export interface ReminderInput {
  title: string
  note: string | null
  calendarType: CalendarType
  year: number
  month: number
  day: number
  repeatType: RepeatType
  repeatInterval: number
  timeOfDay: string
  timezone: string
  advanceMinutes: number[]
  /** 主题色标识；null 表示未指定，前端按 id 兜底 */
  color: string | null
  active: boolean
}

export type ValidationResult =
  | { ok: true; value: ReminderInput }
  | { ok: false; field: string; message: string }

const REPEAT_TYPES: readonly RepeatType[] = ['none', 'daily', 'weekly', 'monthly', 'yearly']
const MAX_TITLE = 100
const MAX_NOTE = 500
/** 最大提前量：一年。再大就没有提醒意义了 */
const MAX_ADVANCE_MINUTES = 365 * 1440
/** 最多几个提前档位，防止一次配置生成过多通知 */
const MAX_ADVANCE_COUNT = 10

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v)
}

/** 校验并规整一条提醒输入。失败时指出具体字段，便于前端定位。 */
export function validateReminderInput(raw: unknown): ValidationResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, field: 'body', message: '请求体必须是对象' }
  }
  const r = raw as Record<string, unknown>

  const title = typeof r.title === 'string' ? r.title.trim() : ''
  if (!title) return { ok: false, field: 'title', message: '标题不能为空' }
  if (title.length > MAX_TITLE) {
    return { ok: false, field: 'title', message: `标题不能超过 ${MAX_TITLE} 字` }
  }

  let note: string | null = null
  if (r.note !== undefined && r.note !== null && r.note !== '') {
    if (typeof r.note !== 'string') {
      return { ok: false, field: 'note', message: '备注必须是文本' }
    }
    const trimmed = r.note.trim()
    if (trimmed.length > MAX_NOTE) {
      return { ok: false, field: 'note', message: `备注不能超过 ${MAX_NOTE} 字` }
    }
    note = trimmed || null
  }

  if (r.calendarType !== 'solar' && r.calendarType !== 'lunar') {
    return { ok: false, field: 'calendarType', message: '日历类型只能是 solar 或 lunar' }
  }
  const calendarType = r.calendarType

  if (!isInt(r.year) || r.year < 1900 || r.year > 2200) {
    return { ok: false, field: 'year', message: '年份需在 1900–2200 之间' }
  }
  // 农历闰月用负月份表示，所以 lunar 时允许 -12..12
  const monthMin = calendarType === 'lunar' ? -12 : 1
  const monthMax = 12
  if (!isInt(r.month) || r.month < monthMin || r.month > monthMax || (calendarType === 'lunar' && r.month === 0)) {
    return { ok: false, field: 'month', message: `月份需在 ${monthMin}–${monthMax} 之间` }
  }
  if (!isInt(r.day) || r.day < 1 || r.day > 31) {
    return { ok: false, field: 'day', message: '日期需在 1–31 之间' }
  }

  // 具体日历合法性
  if (calendarType === 'lunar') {
    if (!isValidLunarDate({ year: r.year, month: r.month, day: r.day })) {
      return { ok: false, field: 'day', message: '这个农历日期不存在（请检查闰月与大小月）' }
    }
  } else {
    const daysInMonth = new Date(Date.UTC(r.year, r.month, 0)).getUTCDate()
    if (r.day > daysInMonth) {
      return { ok: false, field: 'day', message: '这个公历日期不存在' }
    }
  }

  if (typeof r.repeatType !== 'string' || !REPEAT_TYPES.includes(r.repeatType as RepeatType)) {
    return { ok: false, field: 'repeatType', message: '重复类型不合法' }
  }
  const repeatType = r.repeatType as RepeatType

  const repeatInterval = r.repeatInterval === undefined ? 1 : r.repeatInterval
  if (!isInt(repeatInterval) || repeatInterval < 1 || repeatInterval > 365) {
    return { ok: false, field: 'repeatInterval', message: '重复间隔需在 1–365 之间' }
  }

  const timeOfDay = typeof r.timeOfDay === 'string' ? r.timeOfDay : ''
  if (!parseTimeOfDay(timeOfDay)) {
    return { ok: false, field: 'timeOfDay', message: '时间格式需为 HH:mm' }
  }

  const timezone = typeof r.timezone === 'string' && r.timezone ? r.timezone : 'Asia/Shanghai'
  if (!isValidTimezone(timezone)) {
    return { ok: false, field: 'timezone', message: '时区不合法' }
  }

  // 提前分钟：规整、去重、升序；空数组视为 [0]
  let advances: number[] = [0]
  if (Array.isArray(r.advanceMinutes)) {
    const nums = r.advanceMinutes.filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0,
    )
    const unique = Array.from(new Set(nums.map((n) => Math.round(n))))
    if (unique.length > MAX_ADVANCE_COUNT) {
      return { ok: false, field: 'advanceMinutes', message: `最多 ${MAX_ADVANCE_COUNT} 个提前档位` }
    }
    if (unique.some((n) => n > MAX_ADVANCE_MINUTES)) {
      return { ok: false, field: 'advanceMinutes', message: '提前量不能超过一年' }
    }
    advances = unique.length > 0 ? unique.sort((a, b) => a - b) : [0]
  } else if (r.advanceMinutes !== undefined) {
    return { ok: false, field: 'advanceMinutes', message: '提前量必须是数组' }
  }

  const active = r.active === undefined ? true : Boolean(r.active)

  // 主题色：只接受非空短字符串，非法值一律当作未指定（前端按 id 兜底），
  // 不因此拒绝整条输入——颜色是装饰性的，不该挡住保存。
  let color: string | null = null
  if (typeof r.color === 'string' && /^[a-z]{2,16}$/.test(r.color)) {
    color = r.color
  }

  return {
    ok: true,
    value: {
      title,
      note,
      calendarType,
      year: r.year,
      month: r.month,
      day: r.day,
      repeatType,
      repeatInterval,
      timeOfDay,
      timezone,
      advanceMinutes: advances,
      color,
      active,
    },
  }
}

/** 把输入转成完整的 Reminder（补上 id 与时间戳） */
export function toReminder(
  input: ReminderInput,
  id: string,
  nowIso = new Date().toISOString(),
  createdAt = nowIso,
): Reminder {
  return {
    id,
    ...input,
    createdAt,
    updatedAt: nowIso,
  }
}