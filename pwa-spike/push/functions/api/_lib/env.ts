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