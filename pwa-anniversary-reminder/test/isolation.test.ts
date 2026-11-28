/**
 * 真实 SQLite 隔离测试。
 *
 * 为什么不用 mock：数据隔离完全靠 `WHERE owner_id = ?` 每一条都写对。
 * 用 mock 实现 repo 接口，等于自己写一遍 SQL 再自己验证，
 * 测不出「UPDATE 少了 owner_id 条件」这类真实错误。
 *
 * 这里用 node:sqlite 跑真正的迁移脚本，然后调用真正的 repo 函数，
 * 验证 A 用户无法读取、修改、删除 B 用户的数据。
 *
 * D1 是 SQLite，所以这套 SQL 语义与线上一致。
 * 唯一差异是 D1 会返回 meta.changes，这里在适配层补上。
 */

import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, beforeEach } from 'vitest'
import type { D1Database, D1PreparedStatement, D1Result } from '../functions/api/_lib/env'
import {
  deleteReminder,
  getReminder,
  insertReminder,
  listReminders,
  purgePendingNotifications,
  updateReminder,
} from '../functions/api/_lib/reminders-repo'
import { toReminder, type ReminderInput } from '../shared/reminder-input'
import { claimOrphanData, listActiveUsers } from '../functions/api/_lib/users-repo'
import { hashPassphrase, verifyPassphrase } from '../shared/passphrase'
import { createD1SchedulerDb } from '../functions/api/_lib/scheduler-db'
import { dispatchDueWithMeta, type PushFn } from '../worker/cron'

const MIGRATIONS = ['0001_init.sql', '0002_users.sql', '0003_reminder_color.sql']

/** 把 node:sqlite 适配成 D1Database 的最小形状 */
function createTestDb(): D1Database {
  const db = new DatabaseSync(':memory:')
  for (const file of MIGRATIONS) {
    const sql = readFileSync(join(process.cwd(), 'migrations', file), 'utf-8')
    db.exec(sql)
  }

  function prepare(query: string): D1PreparedStatement {
    let bound: unknown[] = []
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        bound = values
        return stmt
      },
      async first<T = unknown>(): Promise<T | null> {
        // node:sqlite 遇到 undefined 参数会报错，这里统一转成 null
        const params = bound.map((v) => (v === undefined ? null : v))
        const row = db.prepare(query).get(...(params as never[]))
        return (row as T) ?? null
      },
      async all<T = unknown>(): Promise<D1Result<T>> {
        const params = bound.map((v) => (v === undefined ? null : v))
        const rows = db.prepare(query).all(...(params as never[]))
        return { results: rows as T[], success: true }
      },
      async run(): Promise<D1Result> {
        const params = bound.map((v) => (v === undefined ? null : v))
        const info = db.prepare(query).run(...(params as never[]))
        return {
          results: [],
          success: true,
          meta: { changes: Number(info.changes) },
        }
      },
    }
    return stmt
  }

  return {
    prepare,
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = []
      for (const s of statements) out.push((await s.run()) as D1Result<T>)
      return out
    },
  }
}

const USER_A = 'user-a'
const USER_B = 'user-b'

function input(over: Partial<ReminderInput> = {}): ReminderInput {
  return {
    title: '生日',
    note: null,
    calendarType: 'solar',
    year: 2025,
    month: 6,
    day: 1,
    repeatType: 'yearly',
    repeatInterval: 1,
    timeOfDay: '09:00',
    timezone: 'Asia/Shanghai',
    advanceMinutes: [0],
    active: true,
    ...over,
  }
}

async function seedUsers(db: D1Database) {
  const now = new Date('2026-01-01T00:00:00Z').toISOString()
  for (const [id, label] of [
    [USER_A, 'a'],
    [USER_B, 'b'],
  ] as const) {
    const hash = await hashPassphrase('pass-' + label)
    await db
      .prepare('INSERT INTO users (id, label, pass_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, label, hash, now)
      .run()
  }
}

describe('真实 SQLite：数据隔离', () => {
  let db: D1Database
  let aReminderId: string
  let bReminderId: string

  beforeEach(async () => {
    db = createTestDb()
    await seedUsers(db)

    aReminderId = crypto.randomUUID()
    bReminderId = crypto.randomUUID()
    await insertReminder(db, USER_A, toReminder(input({ title: 'A 的生日' }), aReminderId))
    await insertReminder(db, USER_B, toReminder(input({ title: 'B 的生日' }), bReminderId))
  })

  it('列表只返回自己的提醒', async () => {
    const aList = await listReminders(db, USER_A)
    const bList = await listReminders(db, USER_B)
    expect(aList.map((r) => r.title)).toEqual(['A 的生日'])
    expect(bList.map((r) => r.title)).toEqual(['B 的生日'])
  })

  it('取别人的提醒返回 null', async () => {
    expect(await getReminder(db, USER_A, aReminderId)).not.toBeNull()
    expect(await getReminder(db, USER_A, bReminderId)).toBeNull()
  })

  it('改不动别人的提醒', async () => {
    const changed = await updateReminder(
      db,
      USER_A,
      bReminderId,
      input({ title: '被篡改' }),
      new Date().toISOString(),
    )
    expect(changed).toBe(false)
    // B 的数据原样不动
    const b = await getReminder(db, USER_B, bReminderId)
    expect(b?.title).toBe('B 的生日')
  })

  it('删不掉别人的提醒', async () => {
    const deleted = await deleteReminder(db, USER_A, bReminderId)
    expect(deleted).toBe(false)
    expect(await getReminder(db, USER_B, bReminderId)).not.toBeNull()
  })

  it('改自己的提醒成功且只影响自己', async () => {
    const changed = await updateReminder(
      db,
      USER_A,
      aReminderId,
      input({ title: 'A 改过的' }),
      new Date().toISOString(),
    )
    expect(changed).toBe(true)
    expect((await getReminder(db, USER_A, aReminderId))?.title).toBe('A 改过的')
    expect((await getReminder(db, USER_B, bReminderId))?.title).toBe('B 的生日')
  })

  it('清通知时传别人的 reminderId 不会误删', async () => {
    // 给 B 的提醒造一条待发通知
    await db
      .prepare(
        `INSERT INTO notifications (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('n-b', bReminderId, 1000, 0, 1000, '2026-01-01')
      .run()

    // A 试图以自己身份清 B 的通知
    const purged = await purgePendingNotifications(db, USER_A, bReminderId)
    expect(purged).toBe(0)

    const row = await db
      .prepare('SELECT count(*) AS n FROM notifications WHERE reminder_id = ?')
      .bind(bReminderId)
      .first<{ n: number }>()
    expect(row?.n).toBe(1)
  })

  it('数据库层面的 owner_id 确实写入了', async () => {
    const row = await db
      .prepare('SELECT owner_id FROM reminders WHERE id = ?')
      .bind(aReminderId)
      .first<{ owner_id: string }>()
    expect(row?.owner_id).toBe(USER_A)
  })
})

describe('真实 SQLite：旧数据认领', () => {
  it('建第一个用户后，无主数据划给该用户', async () => {
    const db = createTestDb()
    // 模拟单用户版本升级：有提醒但没有 owner_id
    const legacyId = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO reminders (id, title, calendar_type, year, month, day,
           repeat_type, repeat_interval, time_of_day, timezone, advance_minutes,
           active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        legacyId,
        '老数据',
        'solar',
        2020,
        1,
        1,
        'yearly',
        1,
        '09:00',
        'Asia/Shanghai',
        '[0]',
        1,
        '2020-01-01',
        '2020-01-01',
      )
      .run()
    await db
      .prepare(
        `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind('legacy-sub', 'https://push.example/legacy', 'p', 'a', '2020-01-01')
      .run()

    await seedUsers(db)
    await claimOrphanData(db, USER_A)

    const r = await db
      .prepare('SELECT owner_id FROM reminders WHERE id = ?')
      .bind(legacyId)
      .first<{ owner_id: string }>()
    const s = await db
      .prepare('SELECT owner_id FROM push_subscriptions WHERE id = ?')
      .bind('legacy-sub')
      .first<{ owner_id: string }>()
    expect(r?.owner_id).toBe(USER_A)
    expect(s?.owner_id).toBe(USER_A)
  })

  it('第二个用户不会抢走已认领的数据', async () => {
    const db = createTestDb()
    const legacyId = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO reminders (id, title, calendar_type, year, month, day,
           repeat_type, repeat_interval, time_of_day, timezone, advance_minutes,
           active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        legacyId,
        '老数据',
        'solar',
        2020,
        1,
        1,
        'yearly',
        1,
        '09:00',
        'Asia/Shanghai',
        '[0]',
        1,
        '2020-01-01',
        '2020-01-01',
      )
      .run()

    await seedUsers(db)
    await claimOrphanData(db, USER_A)
    await claimOrphanData(db, USER_B) // 第二次调用不应改变结果

    const r = await db
      .prepare('SELECT owner_id FROM reminders WHERE id = ?')
      .bind(legacyId)
      .first<{ owner_id: string }>()
    expect(r?.owner_id).toBe(USER_A)
  })
})

describe('真实 SQLite：用户与口令', () => {
  it('停用的用户不出现在登录候选里', async () => {
    const db = createTestDb()
    await seedUsers(db)
    await db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').bind(USER_B).run()

    const active = await listActiveUsers(db)
    expect(active.map((u) => u.id)).toEqual([USER_A])
  })

  it('口令哈希可校验，错误口令不通过', async () => {
    const hash = await hashPassphrase('my-secret-pass')
    expect(await verifyPassphrase('my-secret-pass', hash)).toBe(true)
    expect(await verifyPassphrase('wrong-pass', hash)).toBe(false)
  })
})

/**
 * 真实 SQLite：调度层的跨用户隔离。
 *
 * 这是本项目最严重问题的验证点。调度器有两条 SQL 决定推送去向：
 *   - claimDueNotifications 必须带出 owner_id（JOIN reminders）
 *   - listSubscriptions 必须按 owner_id 过滤
 * 任意一条写错，A 的纪念日就会弹到 B 的手机上。
 */
describe('真实 SQLite：调度层按 owner 分流', () => {
  async function seedDue(db: D1Database) {
    await seedUsers(db)
    const rid = crypto.randomUUID()
    await insertReminder(db, USER_A, toReminder(input({ title: 'A 的生日' }), rid))
    // 一条已到期未发送的通知
    await db
      .prepare(
        `INSERT INTO notifications (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('n-1', rid, 1000, 0, 1000, '2026-01-01')
      .run()
    // 两个用户各有一条订阅
    for (const [owner, endpoint] of [
      [USER_A, 'https://push.example/a'],
      [USER_B, 'https://push.example/b'],
    ] as const) {
      await db
        .prepare(
          `INSERT INTO push_subscriptions (id, owner_id, endpoint, p256dh, auth, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind('sub-' + endpoint.slice(-1), owner, endpoint, 'p', 'a', '2026-01-01')
        .run()
    }
    return rid
  }

  it('claimDueNotifications 带出正确的 ownerId', async () => {
    const db = createTestDb()
    const rid = await seedDue(db)
    const sched = createD1SchedulerDb(db)
    const due = await sched.claimDueNotifications(Date.now(), 10)

    expect(due).toHaveLength(1)
    expect(due[0]?.reminderId).toBe(rid)
    expect(due[0]?.ownerId).toBe(USER_A)
  })

  it('listSubscriptions 只返回该用户的订阅', async () => {
    const db = createTestDb()
    await seedDue(db)
    const sched = createD1SchedulerDb(db)

    const aSubs = await sched.listSubscriptions(USER_A)
    const bSubs = await sched.listSubscriptions(USER_B)
    expect(aSubs.map((s) => s.endpoint)).toEqual(['https://push.example/a'])
    expect(bSubs.map((s) => s.endpoint)).toEqual(['https://push.example/b'])
  })

  it('端到端：只有通知所有者的订阅收到推送', async () => {
    const db = createTestDb()
    await seedDue(db)
    const sched = createD1SchedulerDb(db)

    const delivered: string[] = []
    const push: PushFn = async (sub) => {
      delivered.push(sub.endpoint)
      return { ok: true }
    }

    // 用真实的 D1 调度实现跑一次派发
    await dispatchDueWithMeta(
      sched,
      push,
      { nowMs: Date.now() },
      () => ({ title: 'A 的生日', lunarLabel: null, localDate: '2026-01-01' }),
    )

    expect(delivered).toEqual(['https://push.example/a'])
    expect(delivered).not.toContain('https://push.example/b')
  })

  it('无 owner 的脏数据不会被派发', async () => {
    const db = createTestDb()
    await seedUsers(db)
    const rid = crypto.randomUUID()
    // 直接插入 owner_id 为 NULL 的提醒（模拟认领前的脏数据）
    await db
      .prepare(
        `INSERT INTO reminders (id, title, calendar_type, year, month, day,
           repeat_type, repeat_interval, time_of_day, timezone, advance_minutes,
           active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(rid, '无主', 'solar', 2025, 6, 1, 'yearly', 1, '09:00', 'Asia/Shanghai', '[0]', 1, '', '')
      .run()
    await db
      .prepare(
        `INSERT INTO notifications (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('n-orphan', rid, 1000, 0, 1000, '2026-01-01')
      .run()

    const sched = createD1SchedulerDb(db)
    const due = await sched.claimDueNotifications(Date.now(), 10)
    // JOIN 条件里 owner_id IS NOT NULL，脏数据不会被捞出来
    expect(due).toHaveLength(0)
  })
})

describe('真实 SQLite：补货批量查询', () => {
  it('existingKeysForAll 一次返回全窗口的键', async () => {
    const db = createTestDb()
    await seedUsers(db)
    const r1 = crypto.randomUUID()
    const r2 = crypto.randomUUID()
    await insertReminder(db, USER_A, toReminder(input({ title: 'A' }), r1))
    await insertReminder(db, USER_B, toReminder(input({ title: 'B' }), r2))
    for (const [nid, rid] of [
      ['n1', r1],
      ['n2', r2],
    ] as const) {
      await db
        .prepare(
          `INSERT INTO notifications (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(nid, rid, 5000, 0, 5000, '2026-01-01')
        .run()
    }

    const sched = createD1SchedulerDb(db)
    const keys = await sched.existingKeysForAll(0, 10000)
    // 两条不同用户的都有，说明是真的一次全量查询
    expect(keys.size).toBe(2)
    expect(keys.has(`${r1}|5000|0`)).toBe(true)
    expect(keys.has(`${r2}|5000|0`)).toBe(true)
  })

  it('窗口外的不返回', async () => {
    const db = createTestDb()
    await seedUsers(db)
    const r1 = crypto.randomUUID()
    await insertReminder(db, USER_A, toReminder(input(), r1))
    await db
      .prepare(
        `INSERT INTO notifications (id, reminder_id, occurrence_at, advance_minutes, fire_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind('n1', r1, 999999, 0, 999999, '2026-01-01')
      .run()

    const sched = createD1SchedulerDb(db)
    const keys = await sched.existingKeysForAll(0, 1000)
    expect(keys.size).toBe(0)
  })
})

/**
 * cron_runs 的 30 天自动清理。
 *
 * 这条 SQL 每次 cron 都会执行，写错的后果是「删掉还要用的日志」
 * 或「越删越少什么都没留下」。边界值必测：正好 30 天前的必须保留。
 */
describe('真实 SQLite：cron_runs 日志保留期', () => {
  const RETENTION_MS = 30 * 86400000

  function seed(db: D1Database, now: number, rows: Array<[string, number]>) {
    const ins = db.prepare('INSERT INTO cron_runs (id, started_at) VALUES (?, ?)')
    return Promise.all(rows.map(([id, ts]) => ins.bind(id, ts).run()))
  }

  it('只删 30 天前的，边界值与近期全部保留', async () => {
    const db = createTestDb()
    const now = Date.UTC(2026, 10, 28, 4, 0, 0)
    await seed(db, now, [
      ['too-old-31', now - 31 * 86400000],
      ['too-old-40', now - 40 * 86400000],
      ['edge-30', now - RETENTION_MS], // 正好 30 天前，必须保留
      ['recent-29', now - 29 * 86400000],
      ['just-now', now - 1000],
    ])

    // 与 functions/api/cron.ts 中完全一致的语句
    await db
      .prepare('DELETE FROM cron_runs WHERE started_at < ?')
      .bind(now - RETENTION_MS)
      .run()

    const { results } = await db
      .prepare('SELECT id FROM cron_runs ORDER BY started_at')
      .all<{ id: string }>()
    expect(results.map((r) => r.id)).toEqual(['edge-30', 'recent-29', 'just-now'])
  })

  it('日志很少时不会误删任何东西', async () => {
    const db = createTestDb()
    const now = Date.UTC(2026, 10, 28, 4, 0, 0)
    await seed(db, now, [
      ['a', now - 1000],
      ['b', now - 2000],
    ])
    await db
      .prepare('DELETE FROM cron_runs WHERE started_at < ?')
      .bind(now - RETENTION_MS)
      .run()

    const row = await db.prepare('SELECT count(*) AS n FROM cron_runs').first<{ n: number }>()
    expect(row?.n).toBe(2)
  })
})