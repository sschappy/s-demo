/**
 * 前后端共用类型定义。
 * 这里只放数据形状，不含任何运行时逻辑，保证可被 Worker 与浏览器同时引用。
 */

/** 日历类型 */
export type CalendarType = 'solar' | 'lunar'

/** 重复规则类型 */
export type RepeatType =
  | 'none'      // 一次性
  | 'daily'     // 每 N 天
  | 'weekly'    // 每 N 周（同一星期几）
  | 'monthly'   // 每 N 月（同一日）
  | 'yearly'    // 每 N 年（同一月日）

/** 一条提醒的定义（存库形状） */
export interface Reminder {
  id: string
  title: string
  note: string | null

  calendarType: CalendarType

  /**
   * 起始日期。
   * solar: 公历年月日
   * lunar: 农历年月日，month 为负表示闰月（与 lunar-javascript 约定一致）
   */
  year: number
  month: number
  day: number

  repeatType: RepeatType
  /** 重复间隔，>= 1。repeatType 为 none 时忽略 */
  repeatInterval: number

  /** 当天提醒时间，格式 "HH:mm"，24 小时制 */
  timeOfDay: string
  /** IANA 时区，当前 MVP 固定 Asia/Shanghai */
  timezone: string

  /**
   * 提前提醒分钟数数组，升序。
   * 0 = 当天准时；1440 = 提前 1 天；4320 = 提前 3 天。
   * 空数组等价于 [0]。
   */
  advanceMinutes: number[]

  /**
   * 主题色标识，如 'rose'、'indigo'。
   *
   * 存标识而不是色值：深浅模式各有一套色板，前端各自映射。
   * 为 null 时前端按 id 哈希兜底，保证旧数据也能有区分度。
   */
  color: string | null

  active: boolean
  createdAt: string
  updatedAt: string
}

/**
 * 一次「发生」：提醒逻辑上的某个到期时刻。
 * occurrenceAtMs 是「提醒时刻本身」的 UTC 毫秒时间戳，
 * 用于唯一标识一次发生，也是幂等键的一部分。
 */
export interface Occurrence {
  reminderId: string
  /** 该次发生在用户本地时区的日期 YYYY-MM-DD */
  localDate: string
  /** 提醒时刻的 UTC 毫秒时间戳 */
  occurrenceAtMs: number
  /** 农历日期的人类可读描述，如「闰六月初一」；公历提醒为 null */
  lunarLabel: string | null
}

/** 一条待推送的通知（物化后的行） */
export interface PendingNotification {
  reminderId: string
  occurrenceAtMs: number
  /** 相对发生时刻提前多少分钟；0 表示准时 */
  advanceMinutes: number
  /** 实际应推送的 UTC 毫秒时间戳 = occurrenceAtMs - advanceMinutes * 60000 */
  fireAtMs: number
}

/** 回退策略：闰月不存在时的处理方式 */
export type LeapMonthFallback = 'flat' | 'skip'

/** 回退策略：小月无三十时的处理方式 */
export type DayThirtyFallback = 'twenty-nine' | 'next-month' | 'skip'

export interface LunarOptions {
  leapMonthFallback: LeapMonthFallback
  dayThirtyFallback: DayThirtyFallback
}