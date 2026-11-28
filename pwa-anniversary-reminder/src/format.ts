/**
 * 倒计时与日期展示的小工具。
 *
 * 全部基于「本地日期 + 时区」，不做跨时区换算——
 * 纪念日是「那一天的日期」，不是「那一刻的时间戳」。
 */

/**
 * 倒计时文案。
 *
 * 输入必须是「按日历日算的天数差」+「实际剩余分钟数」。
 * 两个都要，因为单靠天数是表达不出「今天下午 3 点」的：
 *   daysLeft=0, inMinutes=5    → 马上
 *   daysLeft=0, inMinutes=180  → 今天 3 小时后
 *   daysLeft=1                 → 明天
 *
 * 早期版本只有 daysLeft 且用 Math.ceil(毫秒差/天) 计算，
 * 结果「5 分钟后」被算成 1 天 → 显示「明天」。这是真 bug，已修。
 */
export function formatCountdown(daysLeft: number, inMinutes: number): string {
  if (daysLeft < 0) return `已过 ${-daysLeft} 天`

  if (daysLeft === 0) {
    if (inMinutes <= 1) return '马上'
    if (inMinutes < 60) return `${inMinutes} 分钟后`
    const hours = Math.floor(inMinutes / 60)
    if (hours < 12) return `今天 ${hours} 小时后`
    return '今天'
  }

  if (daysLeft === 1) return '明天'
  if (daysLeft === 2) return '后天'
  if (daysLeft < 30) return `还有 ${daysLeft} 天`
  if (daysLeft < 365) return `还有 ${Math.floor(daysLeft / 30)} 个月`
  const years = daysLeft / 365
  return years < 1.5 ? '还有 1 年' : `还有 ${Math.floor(years)} 年`
}

/** UTC 毫秒 → 本地日期字符串（用时区的日期，不是 UTC 日期） */
export function formatDateInTz(utcMs: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcMs))

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** 农历月份的中文名 */
export function lunarMonthName(month: number): string {
  const abs = Math.abs(month)
  const names = [
    '正', '二', '三', '四', '五', '六',
    '七', '八', '九', '十', '冬', '腊',
  ]
  const name = `${names[abs - 1] ?? String(abs)}月`
  return month < 0 ? `闰${name}` : name
}

/** 农历日的中文名 */
export function lunarDayName(day: number): string {
  if (day === 10) return '初十'
  if (day === 20) return '二十'
  if (day === 30) return '三十'
  const tens = ['初', '十', '廿', '三']
  const units = ['十', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  const t = Math.floor(day / 10)
  const u = day % 10
  if (u === 0) return `${tens[t - 1]}十`
  return `${tens[t]}${units[u]}`
}

/** 把提醒的日期部分渲染成人话 */
export function describeDate(reminder: {
  calendarType: 'solar' | 'lunar'
  year: number
  month: number
  day: number
}): string {
  if (reminder.calendarType === 'lunar') {
    return `农历${lunarMonthName(reminder.month)}${lunarDayName(reminder.day)}`
  }
  const m = String(Math.abs(reminder.month)).padStart(2, '0')
  const d = String(reminder.day).padStart(2, '0')
  return `${reminder.year}-${m}-${d}`
}

/** 倒计时的展示形态 */
export interface CountdownParts {
  /** 大字部分，如 "3"、"今天"、"明天" */
  value: string
  /** 小字单位，如 "天"、"个月"；词形（今天/明天）时为空 */
  unit: string
  /**
   * 紧急度，决定卡片配色：
   *   today  —— 当天，需要强调（暖色）
   *   soon   —— 7 天内
   *   normal —— 30 天内
   *   far    —— 更远或者已过
   */
  tone: 'today' | 'soon' | 'normal' | 'far'
}

/**
 * 把倒计时拆成「大字 + 小字单位」，供列表卡片做大号排版。
 *
 * 与 formatCountdown 的区别：那个返回一整句话（用于无障碍和详情页），
 * 这个返回可分别设置字号的两段，用于卡片视觉。
 * 两者共用同一套判断，改规则时要一起改。
 */
export function countdownParts(daysLeft: number, inMinutes: number): CountdownParts {
  if (daysLeft < 0) {
    return { value: String(-daysLeft), unit: '天前', tone: 'far' }
  }

  if (daysLeft === 0) {
    if (inMinutes <= 1) return { value: '马上', unit: '', tone: 'today' }
    if (inMinutes < 60) return { value: String(inMinutes), unit: '分钟后', tone: 'today' }
    if (inMinutes < 720) {
      return { value: String(Math.floor(inMinutes / 60)), unit: '小时后', tone: 'today' }
    }
    return { value: '今天', unit: '', tone: 'today' }
  }

  if (daysLeft === 1) return { value: '明天', unit: '', tone: 'soon' }
  if (daysLeft === 2) return { value: '后天', unit: '', tone: 'soon' }

  if (daysLeft < 30) return { value: String(daysLeft), unit: '天', tone: 'soon' }
  if (daysLeft < 365) {
    return { value: String(Math.floor(daysLeft / 30)), unit: '个月', tone: 'normal' }
  }

  const years = daysLeft / 365
  return {
    value: years < 1.5 ? '1' : String(Math.floor(years)),
    unit: '年',
    tone: 'far',
  }
}

/** 重复规则的人话描述 */
export function describeRepeat(repeatType: string, interval: number): string {
  switch (repeatType) {
    case 'none':
      return '仅一次'
    case 'daily':
      return interval === 1 ? '每天' : `每 ${interval} 天`
    case 'weekly':
      return interval === 1 ? '每周' : `每 ${interval} 周`
    case 'monthly':
      return interval === 1 ? '每月' : `每 ${interval} 个月`
    case 'yearly':
      return interval === 1 ? '每年' : `每 ${interval} 年`
    default:
      return repeatType
  }
}

/** 提前量的人话描述 */
export function describeAdvance(minutes: number): string {
  if (minutes === 0) return '当天'
  if (minutes % 1440 === 0) {
    const d = minutes / 1440
    return d === 1 ? '提前 1 天' : `提前 ${d} 天`
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60
    return h === 1 ? '提前 1 小时' : `提前 ${h} 小时`
  }
  return `提前 ${minutes} 分钟`
}