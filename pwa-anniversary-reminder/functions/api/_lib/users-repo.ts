/**
 * users 表的访问层。
 *
 * 与 reminders-repo 同样的组织方式：SQL 集中在这里，
 * 业务代码里看不到字符串拼接。
 */

import type { D1Database } from './env'

/** 数据库里的行形状 */
export interface UserRow {
  id: string
  label: string
  pass_hash: string
  disabled: number
  created_at: string
}

/** 对外的用户信息。绝不包含 pass_hash —— 它会经由 API 返回。 */
export interface UserPublic {
  id: string
  label: string
}

export function rowToUserPublic(row: UserRow): UserPublic {
  return { id: row.id, label: row.label }
}

/** 列出所有未停用的用户（登录校验要用） */
export async function listActiveUsers(db: D1Database): Promise<UserRow[]> {
  const { results } = await db
    .prepare(
      'SELECT id, label, pass_hash, disabled, created_at FROM users WHERE disabled = 0 ORDER BY created_at ASC',
    )
    .all<UserRow>()
  return results
}

export async function getUser(db: D1Database, id: string): Promise<UserRow | null> {
  return db
    .prepare('SELECT id, label, pass_hash, disabled, created_at FROM users WHERE id = ?')
    .bind(id)
    .first<UserRow>()
}

export async function getUserByLabel(db: D1Database, label: string): Promise<UserRow | null> {
  return db
    .prepare('SELECT id, label, pass_hash, disabled, created_at FROM users WHERE label = ?')
    .bind(label)
    .first<UserRow>()
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT count(*) AS n FROM users').first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * 认领无主数据。
 *
 * 场景：从单用户版本升级上来时，reminders / push_subscriptions 里
 * 已有行但 owner_id 为 NULL。创建第一个用户时把它们划给该用户。
 *
 * 只在 owner_id IS NULL 上生效，所以重复调用是安全的——
 * 一旦认领过，后续新建的用户不会抢走已有数据。
 */
export async function claimOrphanData(db: D1Database, ownerId: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE reminders SET owner_id = ? WHERE owner_id IS NULL').bind(ownerId),
    db
      .prepare('UPDATE push_subscriptions SET owner_id = ? WHERE owner_id IS NULL')
      .bind(ownerId),
  ])
}