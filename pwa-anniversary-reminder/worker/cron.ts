/**
 * 提醒调度核心：补货（物化通知）+ 取待推送 + 标记已推送。
 *
 * 与运行时解耦：这里只依赖一个最小的数据库接口，既能在 Worker 里用 D1，
 * 也能在测试里用内存实现，便于把最容易出错的部分测透。
 */

import { formatAdvanceLabel, materializeNotifications } from '../shared/schedule'
import { utcMsToLocalDateTime } from '../shared/dateutil'
import { DEFAULT_LUNAR_OPTIONS, formatLunarLabel, solarToLunar } from '../shared/lunar'
import type { Reminder } from '../shared/types'

/** 数据库抽象：只暴露调度需要的几条语句 */
export interface SchedulerDb {
  /** 取出所有活跃提醒 */
  listActiveReminders(): Promise<Reminder[]>
  /** 某个提醒在 [from, to] 内已存在的通知键（reminderId|occurrenceAt|advance） */
  existingKeys(reminderId: string, fromMs: number, toMs: number): Promise<Set<string>>
  insertNotifications(
    rows: Array<{
      id: string
      reminderId: string
      occurrenceAtMs: number
      advanceMinutes: number
      fireAtMs: number
    }>,
  ): Promise<void>
  /** 取 fire_at <= now 且未发送的通知 */
  claimDueNotifications(
    nowMs: number,
    limit: number,
  ): Promise<
    Array<{
      id: string
      reminderId: string
      occurrenceAtMs: number
      advanceMinutes: number
    }>
  >
  /** 标记已发送 */
  markSent(id: string, sentAtMs: number): Promise<void>
  /** 标记失败（累加 attempts，记录错误） */
  markFailed(id: string, error: string): Promise<void>
  /** 删除失效订阅 */
  deleteSubscription(endpoint: string): Promise<void>
  listSubscriptions(): Promise<Array<{ id: string; endpoint: string; p256dh: string; auth: string }>>
}

export type PushFn = (
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: { title: string; body: string; url?: string; tag?: string },
) => Promise<
  | { ok: true }
  | { ok: false; gone: true; status: number }
  | { ok: false; gone: false; status: number; error: string }
>

export interface CronOptions {
  nowMs: number
  /** 每次最多处理的通知条数。Workers 免费版 CPU 只有 10ms，必须限量 */
  batchSize?: number
  /** 补货窗口天数 */
  refillDays?: number
  /** 单次 cron 最多补货的提醒数 */
  maxRefillReminders?: number
  /**
   * 补货回看宽限（毫秒）。
   *
   * 必须大于 0，否则会有真实的漏推：
   * cron 在 09:01 运行时，「09:00 到期」的通知因 fireAt < now 而被
   * materializeNotifications 过滤掉，且永远不会再被创建。
   * 典型触发场景：首次部署、数据库恢复、cron 长时间中断。
   *
   * 默认 1 小时：迟到不超过 1 小时的提醒仍会补推，更早的则跳过
   * （纪念日场景下，隔夜的提醒已经没意义了）。
   */
  lookbackMs?: number
}

export interface CronResult {
  refilled: number
  picked: number
  sent: number
  failed: number
  goneSubscriptions: number
}

/** 通知 id 生成。用过期时间与档位保证同一逻辑通知稳定得到同一 id */
export function notificationId(
  reminderId: string,
  occurrenceAtMs: number,
  advanceMinutes: number,
): string {
  return `n_${reminderId}_${occurrenceAtMs}_${advanceMinutes}`
}

/**
 * 补货：确保每条活跃提醒在未来 refillDays 天内的通知都已入库。
 *
 * 幂等：先用 existingKeys 查出已存在的键，只插入缺失的。
 * 即使两个 cron 并发执行，数据库层还有 UNIQUE 约束兜底。
 *
 * 关键：起点不是 now，而是 now - lookbackMs。
 * 否则「刚好在两次 cron 之间到期」的通知会被永久漏掉。
 */
export async function refill(
  db: SchedulerDb,
  options: CronOptions,
): Promise<{ inserted: number; reminders: number }> {
  const refillDays = options.refillDays ?? 45
  const lookbackMs = options.lookbackMs ?? 3600000
  const now = options.nowMs
  const from = now - lookbackMs
  const horizon = now + refillDays * 86400000
  const maxReminders = options.maxRefillReminders ?? 50

  const reminders = (await db.listActiveReminders()).slice(0, maxReminders)
  let inserted = 0

  for (const reminder of reminders) {
    const existing = await db.existingKeys(reminder.id, from, horizon)
    const candidates = materializeNotifications(reminder, from, horizon, DEFAULT_LUNAR_OPTIONS)
    const missing = candidates.filter(
      (c) => !existing.has(`${c.reminderId}|${c.occurrenceAtMs}|${c.advanceMinutes}`),
    )
    if (missing.length === 0) continue

    await db.insertNotifications(
      missing.map((m) => ({
        id: notificationId(m.reminderId, m.occurrenceAtMs, m.advanceMinutes),
        reminderId: m.reminderId,
        occurrenceAtMs: m.occurrenceAtMs,
        advanceMinutes: m.advanceMinutes,
        fireAtMs: m.fireAtMs,
      })),
    )
    inserted += missing.length
  }

  return { inserted, reminders: reminders.length }
}

/**
 * 取出到期通知并推送。
 *
 * 流程：
 *   1. claimDueNotifications 取最多 batchSize 条
 *   2. 逐条推送给所有订阅
 *   3. 只要有任一订阅成功即标记已发送（避免重复打扰）
 *   4. gone 的订阅立即删除
 *
 * @param getMeta 按 (提醒 id, 发生时刻) 取文案元信息；返回 null 时用兜底文案
 */
export async function dispatchDueWithMeta(
  db: SchedulerDb,
  push: PushFn,
  options: CronOptions,
  getMeta: (reminderId: string, occurrenceAtMs: number) => ReminderMeta | null,
): Promise<Omit<CronResult, 'refilled'>> {
  const batchSize = options.batchSize ?? 5
  const now = options.nowMs

  const due = await db.claimDueNotifications(now, batchSize)
  if (due.length === 0) {
    return { picked: 0, sent: 0, failed: 0, goneSubscriptions: 0 }
  }

  const subscriptions = await db.listSubscriptions()
  if (subscriptions.length === 0) {
    return { picked: due.length, sent: 0, failed: due.length, goneSubscriptions: 0 }
  }

  let sent = 0
  let failed = 0
  let goneSubscriptions = 0

  for (const item of due) {
    const meta = getMeta(item.reminderId, item.occurrenceAtMs)
    const title = meta?.title ?? '纪念日提醒'
    const advanceLabel = formatAdvanceLabel(item.advanceMinutes)
    const body = meta
      ? `${advanceLabel} · ${meta.localDate}${meta.lunarLabel ? `（${meta.lunarLabel}）` : ''}`
      : advanceLabel

    let anySuccess = false
    let lastError = ''

    for (const sub of subscriptions) {
      const r = await push(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        { title, body, url: '/', tag: `anniv-${item.reminderId}` },
      )
      if (r.ok) {
        anySuccess = true
      } else if (r.gone) {
        await db.deleteSubscription(sub.endpoint)
        goneSubscriptions++
      } else {
        lastError = r.error || `status ${r.status}`
      }
    }

    if (anySuccess) {
      await db.markSent(item.id, now)
      sent++
    } else {
      await db.markFailed(item.id, lastError || '所有订阅均失败')
      failed++
    }
  }

  return { picked: due.length, sent, failed, goneSubscriptions }
}

export interface ReminderMeta {
  title: string
  /** 该次发生的农历描述；公历提醒为 null */
  lunarLabel: string | null
  /** 该次发生的本地日期 YYYY-MM-DD */
  localDate: string
}

/**
 * 构造通知文案所需的元信息。
 *
 * 关键：localDate / lunarLabel 必须来自「这次发生」本身，
 * 而不是当前时间。农历标签由提醒的原始农历定义决定，
 * 这里通过 reminder 的农历字段重新格式化，避免依赖库里存的历史数据。
 */
export function buildReminderMeta(
  reminder: Reminder,
  occurrenceAtMs: number,
): ReminderMeta {
  const local = utcMsToLocalDateTime(occurrenceAtMs, reminder.timezone)
  const localDate = `${String(local.year).padStart(4, '0')}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`

  let lunarLabel: string | null = null
  if (reminder.calendarType === 'lunar') {
    // 用发生日期反查农历，得到准确的农历描述（含闰月标注）
    const lunar = solarToLunar(local.year, local.month, local.day)
    if (lunar) lunarLabel = formatLunarLabel(lunar)
  }

  return { title: reminder.title, lunarLabel, localDate }
}

/**
 * cron 完整流程：先补货，再推送。
 *
 * 顺序很重要：先补货能保证「刚创建的提醒」不会因为通知还没入库而漏推。
 */
export async function runCron(
  db: SchedulerDb,
  push: PushFn,
  options: CronOptions,
): Promise<CronResult> {
  const refillResult = await refill(db, options)

  // 准备文案元信息：按 (reminderId) 缓存，因为同一条提醒的多档通知共享元信息，
  // 但农历标签依赖具体的发生日期，所以键要包含发生时刻
  const reminders = await db.listActiveReminders()
  const reminderById = new Map(reminders.map((r) => [r.id, r]))

  const metaByKey = new Map<string, ReminderMeta>()

  const dispatched = await dispatchDueWithMeta(db, push, options, (reminderId, occAt) => {
    const key = `${reminderId}|${occAt}`
    const cached = metaByKey.get(key)
    if (cached) return cached
    const reminder = reminderById.get(reminderId)
    if (!reminder) return null
    const meta = buildReminderMeta(reminder, occAt)
    metaByKey.set(key, meta)
    return meta
  })

  return { refilled: refillResult.inserted, ...dispatched }
}