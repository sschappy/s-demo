/**
 * 公历日期与时区工具。
 *
 * 设计原则：
 *   - 日期算术一律在「无时区的民用日期」上进行（year/month/day），
 *     避免夏令时导致的「加一天不等于加 86400000 毫秒」这类经典 bug。
 *   - 只在最后一步把「本地日期时间 + 时区」换算成 UTC 毫秒时间戳。
 *   - 时区换算用 Intl API，不硬编码 +08:00，这样历史上存在过夏令时的
 *     时区（如 1986-1991 年的中国）也能算对。
 */

export interface CivilDate {
  year: number
  /** 1-12 */
  month: number
  /** 1-31 */
  day: number
}

export interface CivilDateTime extends CivilDate {
  hour: number
  minute: number
}

/** 用 Date.UTC 做「无时区」日期算术的锚点 */
function toUtcAnchor(d: CivilDate): number {
  return Date.UTC(d.year, d.month - 1, d.day)
}

function fromUtcAnchor(ms: number): CivilDate {
  const dt = new Date(ms)
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

/** 公历某月天数 */
export function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12) throw new RangeError(`月份越界: ${month}`)
  if (month === 2 && isLeapYear(year)) return 29
  return DAYS_IN_MONTH[month - 1]!
}

export function addDays(d: CivilDate, n: number): CivilDate {
  return fromUtcAnchor(toUtcAnchor(d) + n * 86400000)
}

/**
 * 加月份，日溢出时钳到该月最后一天。
 * 例如 1-31 加一个月 → 2-28（平年）或 2-29（闰年）。
 */
export function addMonths(d: CivilDate, n: number): CivilDate {
  const totalMonths = (d.year * 12 + (d.month - 1)) + n
  const year = Math.floor(totalMonths / 12)
  const month = (totalMonths % 12) + 1
  const day = Math.min(d.day, daysInMonth(year, month))
  return { year, month, day }
}

/** 加年份，2-29 在平年钳到 2-28 */
export function addYears(d: CivilDate, n: number): CivilDate {
  const year = d.year + n
  const day = Math.min(d.day, daysInMonth(year, d.month))
  return { year, month: d.month, day }
}

/** 日期比较：a<b 返回 -1，相等 0，a>b 返回 1 */
export function compareDate(a: CivilDate, b: CivilDate): number {
  if (a.year !== b.year) return a.year < b.year ? -1 : 1
  if (a.month !== b.month) return a.month < b.month ? -1 : 1
  if (a.day !== b.day) return a.day < b.day ? -1 : 1
  return 0
}

/** 格式化为 YYYY-MM-DD */
export function formatDate(d: CivilDate): string {
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
}

/** 解析 YYYY-MM-DD */
export function parseDate(s: string): CivilDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
  return { year, month, day }
}

/** 解析 "HH:mm" */
export function parseTimeOfDay(s: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour > 23 || minute > 59) return null
  return { hour, minute }
}

/**
 * 计算某 UTC 时刻在指定时区的偏移分钟数（东八区为 +480）。
 * 用 Intl 反解，正确处理历史夏令时。
 */
export function getTimezoneOffsetMinutes(utcMs: number, timezone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts = dtf.formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  )
  // asUtc 是「把本地时间当成 UTC 读出来的毫秒数」，两者差值即偏移
  return Math.round((asUtc - utcMs) / 60000)
}

/**
 * 把「某时区的本地日期时间」换算成 UTC 毫秒时间戳。
 *
 * 处理夏令时歧义的方式：先按粗略偏移求一次，再用真实偏移修正一次。
 * 对于不存在的本地时间（夏令时跳过的那个小时），会落到跳变后的时刻。
 */
export function localDateTimeToUtcMs(dt: CivilDateTime, timezone: string): number {
  const naiveUtc = Date.UTC(dt.year, dt.month - 1, dt.day, dt.hour, dt.minute, 0)
  // 第一次估算：用 naiveUtc 时刻的偏移
  let offset = getTimezoneOffsetMinutes(naiveUtc, timezone)
  let candidate = naiveUtc - offset * 60000
  // 第二次修正：用候选时刻的真实偏移
  const offset2 = getTimezoneOffsetMinutes(candidate, timezone)
  if (offset2 !== offset) {
    offset = offset2
    candidate = naiveUtc - offset * 60000
  }
  return candidate
}

/** 把 UTC 毫秒时间戳换算成某时区的本地日期时间 */
export function utcMsToLocalDateTime(utcMs: number, timezone: string): CivilDateTime {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const parts = dtf.formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  }
}

/** 校验 IANA 时区标识是否有效 */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}