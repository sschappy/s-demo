/**
 * Pages Functions 的环境变量类型。
 *
 * 绑定来源：
 *   DB                      -> wrangler.toml [[d1_databases]]
 *   VAPID_PRIVATE_KEY       -> wrangler pages secret put（绝不入库、绝不进 git）
 *   VAPID_PUBLIC_KEY        -> wrangler pages secret put（公开值，放 secret 是为了
 *                              与私钥成对管理，避免代码里的常量与实际密钥不一致）
 *   VAPID_SUBJECT           -> [vars]，形如 mailto:you@example.com
 */
export interface Env {
  DB: D1Database
  VAPID_PRIVATE_KEY?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_SUBJECT?: string
  /**
   * 会话 Cookie 的 HMAC 密钥，建议 32 字节随机串。
   *
   * 注意：多用户版本已不再有全局 LOGIN_PASSPHRASE。
   * 口令以 PBKDF2 哈希存在 users 表里（见 shared/passphrase.ts）。
   * 旧部署残留的 LOGIN_PASSPHRASE 环境变量会被忽略，可以删掉。
   */
  SESSION_SECRET?: string
  /** cron 端点的 Bearer token */
  CRON_TOKEN?: string
}

/** D1 的最小类型声明，避免为一个 spike 引入 @cloudflare/workers-types 全家桶 */
export interface D1Result<T = unknown> {
  results: T[]
  success: boolean
  meta?: { changes?: number }
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = unknown>(): Promise<T | null>
  all<T = unknown>(): Promise<D1Result<T>>
  run(): Promise<D1Result>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>
}