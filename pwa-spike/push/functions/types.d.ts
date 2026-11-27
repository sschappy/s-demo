/**
 * Pages Functions 的最小类型声明。
 *
 * 刻意不装 @cloudflare/workers-types：它体积大、且会与 DOM lib 里已有的
 * Request/Response/WebSocket 等类型重复冲突，为三个验证端点不值得。
 */

interface EventContext<Env = unknown, Params extends string = string, Data = unknown> {
  request: Request
  env: Env
  params: Record<Params, string>
  data: Data
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
}

type PagesFunction<Env = unknown, Params extends string = string, Data = unknown> = (
  context: EventContext<Env, Params, Data>,
) => Response | Promise<Response>