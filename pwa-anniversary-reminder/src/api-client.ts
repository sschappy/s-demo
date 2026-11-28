/**
 * 前端 API 客户端。
 *
 * 统一处理：JSON 序列化、错误提取、401 时提示重新登录。
 * 所有请求都带 credentials: 'same-origin'，因为会话是 HttpOnly Cookie。
 */

export class ApiError extends Error {
  status: number
  code?: string
  field?: string

  constructor(message: string, status: number, code?: string, field?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.field = field
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch (e) {
    throw new ApiError(`网络错误: ${e instanceof Error ? e.message : String(e)}`, 0)
  }

  let data: unknown = null
  const text = await res.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      // 非 JSON 响应（比如 Pages 的 500 页面）
      throw new ApiError(`服务器返回了非 JSON 内容 (HTTP ${res.status})`, res.status)
    }
  }

  const obj = (data ?? {}) as Record<string, unknown>

  if (!res.ok || obj.ok === false) {
    throw new ApiError(
      typeof obj.error === 'string' ? obj.error : `请求失败 (HTTP ${res.status})`,
      res.status,
      typeof obj.code === 'string' ? obj.code : undefined,
      typeof obj.field === 'string' ? obj.field : undefined,
    )
  }

  return obj as T
}

// ---- 鉴权 ----

export interface SessionInfo {
  authenticated: boolean
  configured: boolean
  /** 已登录时返回当前用户；未登录时缺省 */
  user?: { id: string; label: string }
}

export function getSession() {
  return request<SessionInfo & { ok: true }>('/api/auth/session')
}

export function login(passphrase: string) {
  return request<{ ok: true }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ passphrase }),
  })
}

export function logout() {
  return request<{ ok: true }>('/api/auth/logout', { method: 'POST' })
}

// ---- 提醒 ----

export interface NextInfo {
  localDate: string
  atMs: number
  lunarLabel: string | null
  /** 按日历日算的天数差，0 表示今天 */
  daysLeft: number
  /** 距离发生的实际分钟数，用于「就是今天 3 小时后」 */
  inMinutes: number
}

export interface ReminderDTO {
  id: string
  title: string
  note: string | null
  calendarType: 'solar' | 'lunar'
  year: number
  month: number
  day: number
  repeatType: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  repeatInterval: number
  timeOfDay: string
  timezone: string
  advanceMinutes: number[]
  /** 主题色标识，null 时前端按 id 兜底 */
  color: string | null
  active: boolean
  createdAt: string
  updatedAt: string
  next: NextInfo | null
}

export interface ReminderPayload {
  title: string
  note: string | null
  calendarType: 'solar' | 'lunar'
  year: number
  month: number
  day: number
  repeatType: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  repeatInterval: number
  timeOfDay: string
  timezone: string
  advanceMinutes: number[]
  color: string | null
  active: boolean
}

export function listReminders() {
  return request<{ ok: true; reminders: ReminderDTO[]; nowMs: number }>('/api/reminders')
}

export function createReminder(payload: ReminderPayload) {
  return request<{ ok: true; reminder: ReminderDTO }>('/api/reminders', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateReminder(id: string, payload: ReminderPayload) {
  return request<{ ok: true; reminder: ReminderDTO; purgedNotifications: number }>(
    `/api/reminders/${encodeURIComponent(id)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
  )
}

export function deleteReminder(id: string) {
  return request<{ ok: true; deleted: string }>(`/api/reminders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

// ---- 推送 ----

export function getPushPublicKey() {
  return request<{ ok: true; publicKey: string; subject: string }>('/api/push/public-key')
}

export function saveSubscription(body: {
  endpoint: string
  keys: { p256dh: string; auth: string }
  userAgent: string
}) {
  return request<{ ok: true; subscriptionId: string }>('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function sendTestPush(subscriptionId: string) {
  return request<{ ok: true; delivered: true; apnsStatus: number }>('/api/push/test', {
    method: 'POST',
    body: JSON.stringify({ subscriptionId }),
  })
}