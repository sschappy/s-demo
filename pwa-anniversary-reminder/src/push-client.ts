/**
 * 推送订阅（浏览器端）。
 *
 * iOS 硬性约束：Notification / PushManager 只存在于「已添加到主屏幕、
 * 且从主屏图标启动」的独立窗口。Safari 标签页里这些 API 根本不存在。
 */

import { getPushPublicKey, saveSubscription } from './api-client'

export type SubscribeOutcome =
  | { ok: true; subscriptionId: string }
  | { ok: false; reason: SubscribeFailure; message: string }

export type SubscribeFailure = 'no_api' | 'denied' | 'no_sw' | 'server' | 'unknown'

/** base64url → Uint8Array */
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

/** 当前环境是否具备推送能力（不判断是否已授权） */
export function pushSupported(): boolean {
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported'
}

/**
 * 订阅推送并上报服务端。
 *
 * 幂等：已存在订阅且 applicationServerKey 没变时复用；
 * 密钥变了（轮换过）则退订重建。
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
    return { ok: false, reason: 'no_sw', message: 'Service Worker 未就绪，请刷新页面后重试。' }
  }

  let publicKey: string
  try {
    publicKey = (await getPushPublicKey()).publicKey
  } catch (e) {
    return {
      ok: false,
      reason: 'server',
      message: e instanceof Error ? e.message : '获取 VAPID 公钥失败',
    }
  }

  const serverKey = urlBase64ToUint8Array(publicKey)

  let subscription = await reg.pushManager.getSubscription()
  if (subscription) {
    const existingKey = subscription.options?.applicationServerKey
    if (!existingKey || !bytesEqual(new Uint8Array(existingKey), serverKey)) {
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

  const json = subscription.toJSON() as {
    endpoint?: string
    keys?: { p256dh?: string; auth?: string }
  }
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, reason: 'unknown', message: '订阅对象缺少必要字段' }
  }

  try {
    const saved = await saveSubscription({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      userAgent: navigator.userAgent,
    })
    return { ok: true, subscriptionId: saved.subscriptionId }
  } catch (e) {
    return {
      ok: false,
      reason: 'server',
      message: e instanceof Error ? e.message : '保存订阅失败',
    }
  }
}

/**
 * 重新上报已有订阅并拿回 subscriptionId。
 *
 * 为什么需要：页面刷新后 pushManager.getSubscription() 有值，但页面并不知道
 * 服务端的 subscriptionId（它只在上报时返回），导致「发送测试通知」按钮
 * 在刷新后不可用。这里把已有订阅再上报一次，服务端是幂等 upsert，
 * 会返回同一个 id。
 */
export async function reSyncSubscription(): Promise<string | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/sw.js')
  if (!reg) return null
  const sub = await reg.pushManager.getSubscription()
  if (!sub) return null

  const json = sub.toJSON() as {
    endpoint?: string
    keys?: { p256dh?: string; auth?: string }
  }
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null

  try {
    const saved = await saveSubscription({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      userAgent: navigator.userAgent,
    })
    return saved.subscriptionId
  } catch {
    return null
  }
}

/** 当前是否已有有效订阅（用于 UI 显示状态） */
export async function hasSubscription(): Promise<boolean> {
  if (!pushSupported()) return false
  const reg = await navigator.serviceWorker.getRegistration('/sw.js')
  if (!reg) return false
  return (await reg.pushManager.getSubscription()) !== null
}