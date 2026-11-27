/**
 * 浏览器端推送订阅。
 *
 * 硬性约束（iOS 16.4+）：
 *   Notification / PushManager 只存在于「已添加到主屏幕、且从主屏图标启动」
 *   的独立窗口。Safari 标签页里这些 API 根本不存在——不是不支持，是没装。
 *
 * 订阅流程：
 *   1. 拿服务端 VAPID 公钥
 *   2. pushManager.subscribe（若已订阅则复用，但会校验 applicationServerKey 是否一致）
 *   3. 把 endpoint + keys 上报服务端
 */

export interface SubscriptionDTO {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export type SubscribeOutcome =
  | { ok: true; subscriptionId: string; endpoint: string }
  | { ok: false; reason: SubscribeFailure; message: string }

export type SubscribeFailure =
  | 'no_api' // 环境里没有推送 API
  | 'denied' // 用户拒绝通知权限
  | 'no_sw' // Service Worker 未就绪
  | 'server' // 服务端出错
  | 'unknown'

/** base64url → Uint8Array，applicationServerKey 需要二进制 */
function urlBase64ToUint8Array(base64url: string): Uint8Array {
  const pad = base64url.length % 4 === 0 ? '' : '='.repeat(4 - (base64url.length % 4))
  const bin = atob(base64url.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** 环境是否具备推送能力（不判断是否已授权） */
export function pushSupported(): boolean {
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

/**
 * 订阅推送并上报服务端。
 *
 * 幂等：如果已存在订阅且 applicationServerKey 与当前服务端公钥一致，直接复用，
 * 只重新上报一次（保证服务端有记录）。
 * 如果公钥变了（换过密钥），会先退订旧的再新建。
 */
export async function subscribePush(): Promise<SubscribeOutcome> {
  if (!pushSupported()) {
    return {
      ok: false,
      reason: 'no_api',
      message: '当前窗口没有推送 API。iOS 需要先「添加到主屏幕」，再从主屏图标打开。',
    }
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    return {
      ok: false,
      reason: 'denied',
      message:
        permission === 'denied'
          ? '通知权限已被拒绝。请在 系统设置 → 通知 → 纪念日 里重新开启。'
          : '未授予通知权限。',
    }
  }

  const reg = await navigator.serviceWorker.getRegistration('/sw.js')
  if (!reg) {
    return {
      ok: false,
      reason: 'no_sw',
      message: 'Service Worker 未就绪，请稍后重试或刷新页面。',
    }
  }

  // 1. 取服务端公钥
  let publicKey: string
  try {
    const res = await fetch('/api/push/public-key', { cache: 'no-store' })
    const data = (await res.json()) as { ok?: boolean; publicKey?: string; error?: string }
    if (!res.ok || !data.publicKey) {
      return {
        ok: false,
        reason: 'server',
        message: data.error || `获取公钥失败 (HTTP ${res.status})`,
      }
    }
    publicKey = data.publicKey
  } catch (e) {
    return {
      ok: false,
      reason: 'server',
      message: `获取公钥失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  const serverKey = urlBase64ToUint8Array(publicKey)

  // 2. 复用或新建订阅
  let subscription = await reg.pushManager.getSubscription()
  if (subscription) {
    // 服务端密钥换过 -> 旧订阅无效，必须重订
    const existingKey = subscription.options?.applicationServerKey
    const sameKey = existingKey && bytesEqual(new Uint8Array(existingKey), serverKey)
    if (!sameKey) {
      await subscription.unsubscribe()
      subscription = null
    }
  }

  if (!subscription) {
    try {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: serverKey as BufferSource,
      })
    } catch (e) {
      return {
        ok: false,
        reason: 'unknown',
        message: `订阅失败: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
  }

  // 3. 上报服务端
  const json = subscription.toJSON() as {
    endpoint?: string
    keys?: { p256dh?: string; auth?: string }
  }
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, reason: 'unknown', message: '订阅对象缺少必要字段' }
  }

  try {
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        userAgent: navigator.userAgent,
      }),
    })
    const data = (await res.json()) as {
      ok?: boolean
      subscriptionId?: string
      error?: string
    }
    if (!res.ok || !data.ok || !data.subscriptionId) {
      return {
        ok: false,
        reason: 'server',
        message: data.error || `上报订阅失败 (HTTP ${res.status})`,
      }
    }
    return { ok: true, subscriptionId: data.subscriptionId, endpoint: json.endpoint }
  } catch (e) {
    return {
      ok: false,
      reason: 'server',
      message: `上报订阅失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

/** 请求服务端给指定订阅发一条测试推送 */
export async function sendTestPush(
  subscriptionId: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscriptionId }),
    })
    const data = (await res.json()) as {
      ok?: boolean
      delivered?: boolean
      error?: string
      gone?: boolean
    }
    if (res.ok && data.delivered) {
      return { ok: true, message: '服务器已发出推送，稍等几秒应该会收到通知' }
    }
    return { ok: false, message: data.error || `推送失败 (HTTP ${res.status})` }
  } catch (e) {
    return {
      ok: false,
      message: `请求失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}