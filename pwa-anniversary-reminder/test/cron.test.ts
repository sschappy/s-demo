import { describe, expect, it } from 'vitest'
import {
  buildReminderMeta,
  dispatchDueWithMeta,
  notificationId,
  refill,
  runCron,
  type PushFn,
  type SchedulerDb,
} from '../worker/cron'
import { localDateTimeToUtcMs } from '../shared/dateutil'
import type { Reminder } from '../shared/types'

const TZ = 'Asia/Shanghai'
const local = (y: number, m: number, d: number, h = 9, min = 0) =>
  localDateTimeToUtcMs({ year: y, month: m, day: d, hour: h, minute: min }, TZ)

/**
 * 内存版 SchedulerDb。
 * 刻意实现真实的唯一约束语义，这样幂等性测试才有意义——
 * 如果用 mock 什么都放过，就测不出重复插入的问题。
 */
class MemoryDb implements SchedulerDb {
  reminders: Reminder[] = []
  notifications = new Map<
    string,
    {
      id: string
      reminderId: string
      occurrenceAtMs: number
      advanceMinutes: number
      fireAtMs: number
      sentAt: number | null
      attempts: number
      lastError: string | null
    }
  >()
  subscriptions: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = [
    { id: 's1', endpoint: 'https://push.example/1', p256dh: 'pk1', auth: 'a1' },
  ]

  async listActiveReminders(): Promise<Reminder[]> {
    return this.reminders.filter((r) => r.active)
  }

  async existingKeys(_reminderId: string, fromMs: number, toMs: number): Promise<Set<string>> {
    const set = new Set<string>()
    for (const n of this.notifications.values()) {
      if (n.fireAtMs >= fromMs && n.fireAtMs <= toMs + 86400000) {
        set.add(`${n.reminderId}|${n.occurrenceAtMs}|${n.advanceMinutes}`)
      }
    }
    return set
  }

  async insertNotifications(
    rows: Array<{
      id: string
      reminderId: string
      occurrenceAtMs: number
      advanceMinutes: number
      fireAtMs: number
    }>,
  ): Promise<void> {
    for (const r of rows) {
      const key = `${r.reminderId}|${r.occurrenceAtMs}|${r.advanceMinutes}`
      // 模拟 UNIQUE 约束
      const exists = [...this.notifications.values()].some(
        (n) => `${n.reminderId}|${n.occurrenceAtMs}|${n.advanceMinutes}` === key,
      )
      if (exists) throw new Error(`UNIQUE constraint failed: ${key}`)
      this.notifications.set(r.id, { ...r, sentAt: null, attempts: 0, lastError: null })
    }
  }

  async claimDueNotifications(nowMs: number, limit: number) {
    const due = [...this.notifications.values()]
      .filter((n) => n.sentAt === null && n.fireAtMs <= nowMs)
      .sort((a, b) => a.fireAtMs - b.fireAtMs)
      .slice(0, limit)
    return due.map((n) => ({
      id: n.id,
      reminderId: n.reminderId,
      occurrenceAtMs: n.occurrenceAtMs,
      advanceMinutes: n.advanceMinutes,
    }))
  }

  async markSent(id: string, sentAtMs: number): Promise<void> {
    const n = this.notifications.get(id)
    if (n) n.sentAt = sentAtMs
  }

  async markFailed(id: string, error: string): Promise<void> {
    const n = this.notifications.get(id)
    if (n) {
      n.attempts++
      n.lastError = error
    }
  }

  async deleteSubscription(endpoint: string): Promise<void> {
    this.subscriptions = this.subscriptions.filter((s) => s.endpoint !== endpoint)
  }

  async listSubscriptions() {
    return this.subscriptions
  }
}

function makeReminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: '结婚纪念日',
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

const okPush: PushFn = async () => ({ ok: true })

describe('notificationId 稳定性', () => {
  it('相同输入必得相同 id', () => {
    expect(notificationId('r1', 1000, 0)).toBe(notificationId('r1', 1000, 0))
  })

  it('不同档位得到不同 id', () => {
    expect(notificationId('r1', 1000, 0)).not.toBe(notificationId('r1', 1000, 1440))
  })
})

describe('refill 补货', () => {
  it('为单次提醒生成通知', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0, 1440] })]
    const r = await refill(db, { nowMs: local(2025, 5, 1) })
    expect(r.inserted).toBe(2)
  })

  it('重复调用不产生重复行（幂等）', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0, 1440] })]
    const first = await refill(db, { nowMs: local(2025, 5, 1) })
    const second = await refill(db, { nowMs: local(2025, 5, 1) })
    expect(first.inserted).toBe(2)
    expect(second.inserted).toBe(0) // 第二次不应再插入
    expect(db.notifications.size).toBe(2)
  })

  it('时间推进后只为新出现的发生补货', async () => {
    const db = new MemoryDb()
    db.reminders = [
      makeReminder({ repeatType: 'daily', repeatInterval: 1, advanceMinutes: [0] }),
    ]
    await refill(db, { nowMs: local(2025, 6, 1), refillDays: 2 })
    const afterFirst = db.notifications.size
    // 三天后再补货，之前的已存在，只能多出新的一天
    await refill(db, { nowMs: local(2025, 6, 3), refillDays: 2 })
    expect(db.notifications.size).toBeGreaterThan(afterFirst)
    // 关键：总量不应翻倍
    expect(db.notifications.size).toBeLessThan(afterFirst * 2)
  })

  it('未激活的提醒不补货', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ active: false })]
    const r = await refill(db, { nowMs: local(2025, 5, 1) })
    expect(r.inserted).toBe(0)
  })
})

describe('dispatch 推送', () => {
  it('到期的通知被推送并标记已发送', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder()]
    const now = local(2025, 6, 1, 9, 1)
    await refill(db, { nowMs: local(2025, 5, 1) })
    const pushed: string[] = []
    const push: PushFn = async (_sub, payload) => {
      pushed.push(payload.body)
      return { ok: true }
    }
    const r = await dispatchDueWithMeta(db, push, { nowMs: now }, () => ({
      title: '纪念日',
      lunarLabel: null,
      localDate: '2025-06-01',
    }))
    expect(r.picked).toBe(1)
    expect(r.sent).toBe(1)
    expect(pushed).toHaveLength(1)
    // 已标记，不会再次推送
    const again = await dispatchDueWithMeta(db, push, { nowMs: now }, () => null)
    expect(again.picked).toBe(0)
  })

  it('未到期的通知不会被推送', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [4320] })]
    await refill(db, { nowMs: local(2025, 5, 1) })
    const push: PushFn = async () => ({ ok: true })
    // 5/29 才到期，5/28 查不到
    const r = await dispatchDueWithMeta(db, push, { nowMs: local(2025, 5, 28) }, () => null)
    expect(r.picked).toBe(0)
  })

  it('batchSize 限制单次处理数量', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ repeatType: 'daily', repeatInterval: 1, advanceMinutes: [0] })]
    await refill(db, { nowMs: local(2025, 6, 1), refillDays: 10 })
    const push: PushFn = async () => ({ ok: true })
    const r = await dispatchDueWithMeta(
      db,
      push,
      { nowMs: local(2025, 6, 10, 23, 0), batchSize: 3 },
      () => null,
    )
    expect(r.picked).toBeLessThanOrEqual(3)
  })

  it('410 订阅被删除，且不重复删除', async () => {
    const db = new MemoryDb()
    db.subscriptions = [
      { id: 's1', endpoint: 'https://push.example/gone', p256dh: 'p', auth: 'a' },
    ]
    db.reminders = [makeReminder()]
    await refill(db, { nowMs: local(2025, 5, 1) })
    const push: PushFn = async () => ({ ok: false, gone: true, status: 410 })
    const r = await dispatchDueWithMeta(db, push, { nowMs: local(2025, 6, 1, 9, 1) }, () => null)
    expect(r.goneSubscriptions).toBe(1)
    expect(db.subscriptions).toHaveLength(0)
    expect(r.failed).toBe(1)
  })

  it('一个订阅成功即算成功', async () => {
    const db = new MemoryDb()
    db.subscriptions = [
      { id: 's1', endpoint: 'https://push.example/bad', p256dh: 'p', auth: 'a' },
      { id: 's2', endpoint: 'https://push.example/good', p256dh: 'p', auth: 'a' },
    ]
    db.reminders = [makeReminder()]
    await refill(db, { nowMs: local(2025, 5, 1) })
    const push: PushFn = async (sub) =>
      sub.endpoint.includes('good')
        ? { ok: true }
        : { ok: false, gone: false, status: 500, error: 'boom' }
    const r = await dispatchDueWithMeta(db, push, { nowMs: local(2025, 6, 1, 9, 1) }, () => null)
    expect(r.sent).toBe(1)
    expect(r.failed).toBe(0)
  })

  it('全部失败时标记失败并记录原因', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder()]
    await refill(db, { nowMs: local(2025, 5, 1) })
    const push: PushFn = async () => ({ ok: false, gone: false, status: 500, error: 'server down' })
    const r = await dispatchDueWithMeta(db, push, { nowMs: local(2025, 6, 1, 9, 1) }, () => null)
    expect(r.failed).toBe(1)
    const n = [...db.notifications.values()][0]
    expect(n.attempts).toBe(1)
    expect(n.lastError).toBe('server down')
  })

  it('无订阅时不推送但也不崩溃', async () => {
    const db = new MemoryDb()
    db.subscriptions = []
    db.reminders = [makeReminder()]
    await refill(db, { nowMs: local(2025, 5, 1) })
    const r = await dispatchDueWithMeta(db, okPush, { nowMs: local(2025, 6, 1, 9, 1) }, () => null)
    expect(r.sent).toBe(0)
    expect(r.failed).toBe(1)
  })
})

describe('runCron 完整流程', () => {
  it('补货与推送在一个流程内完成', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0, 1440] })]
    const r = await runCron(db, okPush, { nowMs: local(2025, 6, 1, 9, 1) })
    // 6/1 09:00 的准时档 + 5/31 09:00 的提前档（已经过了，不应该被推送）
    expect(r.refilled).toBeGreaterThan(0)
    expect(r.sent).toBeGreaterThanOrEqual(1)
  })

  it('连续两次 cron 不会重复推送', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder()]
    const now = local(2025, 6, 1, 9, 1)
    const first = await runCron(db, okPush, { nowMs: now })
    const second = await runCron(db, okPush, { nowMs: now })
    expect(first.sent).toBe(1)
    expect(second.sent).toBe(0)
  })

  /**
   * 回归测试：cron 在到期时间之后才运行，通知不能丢。
   *
   * 这个 bug 曾经真实存在：materializeNotifications 会过滤掉
   * fireAt < fromMs 的通知，如果 fromMs 取 now，则「09:00 到期、
   * 09:01 才跑 cron」的场景下该通知永远不会被创建，也就永远不会推送。
   * 触发条件：首次部署、数据库恢复、cron 服务中断。
   */
  it('cron 迟到 1 分钟仍能补推（回看宽限）', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0] })]
    const r = await runCron(db, okPush, { nowMs: local(2025, 6, 1, 9, 1) })
    expect(r.refilled).toBe(1)
    expect(r.sent).toBe(1)
  })

  it('cron 迟到 50 分钟仍在宽限内', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0] })]
    const r = await runCron(db, okPush, { nowMs: local(2025, 6, 1, 9, 50) })
    expect(r.sent).toBe(1)
  })

  it('迟到超过宽限窗口则不再补推（避免半夜骚扰）', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0] })]
    // 到期 09:00，cron 在次日 09:00 才跑，超过 1 小时宽限
    const r = await runCron(db, okPush, { nowMs: local(2025, 6, 2, 9, 0) })
    expect(r.sent).toBe(0)
  })

  it('自定义宽限窗口生效', async () => {
    const db = new MemoryDb()
    db.reminders = [makeReminder({ advanceMinutes: [0] })]
    // 宽限设为 10 分钟，迟到 20 分钟应被跳过
    const r = await runCron(db, okPush, {
      nowMs: local(2025, 6, 1, 9, 20),
      lookbackMs: 10 * 60000,
    })
    expect(r.sent).toBe(0)
  })
})

describe('buildReminderMeta 文案元信息', () => {
  it('公历提醒只给本地日期', () => {
    const meta = buildReminderMeta(makeReminder(), local(2025, 6, 1))
    expect(meta.localDate).toBe('2025-06-01')
    expect(meta.lunarLabel).toBeNull()
    expect(meta.title).toBe('结婚纪念日')
  })

  it('农历提醒附带农历描述', () => {
    const meta = buildReminderMeta(
      makeReminder({ calendarType: 'lunar', month: -6, day: 1 }),
      local(2025, 7, 25),
    )
    expect(meta.localDate).toBe('2025-07-25')
    expect(meta.lunarLabel).toBe('闰六月初一')
  })
})