/**
 * Functions 共用的小工具：JSON 响应、错误响应、请求体解析。
 *
 * 放在 `_lib/` 前缀目录下，wrangler 不会把它当成路由
 * （Pages Functions 约定：以 `_` 开头的目录/文件不参与路由）。
 */

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // API 一律不缓存：手机上切回前台时要拿到最新数据
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })
}

export function fail(message: string, status = 400, code?: string): Response {
  return json({ ok: false, error: message, ...(code ? { code } : {}) }, status)
}

export function ok<T extends object>(data: T = {} as T): Response {
  return json({ ok: true, ...data })
}

/** 安全读取 JSON 请求体；格式错误时返回 null 而不是抛异常 */
export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    const text = await request.text()
    if (!text.trim()) return null
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}