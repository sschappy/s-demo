/**
 * Web Push 发送。
 *
 * 用 @block65/webcrypto-web-push：纯 WebCrypto 实现，不含 Node 内置模块依赖，
 * 可在 Cloudflare Workers / Pages Functions 中运行（已实测确认无 node: 导入）。
 *
 * 关键细节（均已实测）：
 *   - VAPID 私钥要传 JWK 的 d 字段（base64url）
 *   - VAPID 公钥是 65 字节未压缩点 0x04||X||Y 的 base64url
 *   - 浏览器订阅的 p256dh 同样是 65 字节点，auth 是 16 字节
 */

import { buildPushPayload } from '@block65/webcrypto-web-push'

export interface PushSubscriptionRecord {
  endpoint: string
  p256dh: string
  auth: string
}

export interface VapidConfig {
  subject: string
  publicKey: string
  privateKey: string
}

export interface PushPayload {
  title: string
  body: string
  /** 点击通知时打开的路径 */
  url?: string
  /** 通知聚合标签，同 tag 的新通知会替换旧的 */
  tag?: string
}

export type PushResult =
  /** status 是推送服务返回的原始状态码（APNs 成功时为 201） */
  | { ok: true; status: number }
  /** 404/410 表示订阅已失效，应删除该订阅 */
  | { ok: false; gone: true; status: number }
  | { ok: false; gone: false; status: number; error: string }

/**
 * 向单个订阅发送推送。
 *
 * 不抛异常，一律返回结构化结果，方便上层批量处理并区分「该删订阅」与「临时失败」。
 */
export async function sendPush(
  subscription: PushSubscriptionRecord,
  payload: PushPayload,
  vapid: VapidConfig,
): Promise<PushResult> {
  let request: Awaited<ReturnType<typeof buildPushPayload>>
  try {
    request = await buildPushPayload(
      {
        data: {
          title: payload.title,
          body: payload.body,
          url: payload.url ?? '/',
          // 库要求值是 Jsonifiable，undefined 不合法；用 null 表示「不聚合」
          tag: payload.tag ?? null,
        },
        options: {
          ttl: 3600,
          urgency: 'high',
          ...(payload.tag ? { topic: payload.tag } : {}),
        },
      },
      {
        endpoint: subscription.endpoint,
        expirationTime: null,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      vapid,
    )
  } catch (e) {
    // 加密失败通常是订阅密钥格式损坏，按失效处理
    return {
      ok: false,
      gone: false,
      status: 0,
      error: `加密失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  let res: Response
  try {
    res = await fetch(subscription.endpoint, {
      method: request.method.toUpperCase(),
      headers: request.headers as Record<string, string>,
      body: request.body,
    })
  } catch (e) {
    return {
      ok: false,
      gone: false,
      status: 0,
      error: `网络错误: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  if (res.ok) return { ok: true, status: res.status }

  // RFC 8030：404 表示订阅不存在，410 表示已注销，两者都应删除订阅
  if (res.status === 404 || res.status === 410) {
    return { ok: false, gone: true, status: res.status }
  }

  let detail = ''
  try {
    detail = (await res.text()).slice(0, 200)
  } catch {
    /* 忽略读取失败 */
  }
  return { ok: false, gone: false, status: res.status, error: detail }
}

/**
 * 生成 VAPID 公钥/私钥对。
 *
 * 这是给「一次性初始化脚本」用的。web-push 官方的 generate-vapid-keys
 * 也能用，但那个包依赖 Node 的 crypto，这里保持零 Node 依赖。
 */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey)
  if (!jwk.x || !jwk.y || !jwk.d) throw new Error('密钥导出失败')

  const x = base64urlToBytes(jwk.x)
  const y = base64urlToBytes(jwk.y)
  const point = new Uint8Array(65)
  point[0] = 4 // 未压缩点标志
  point.set(x, 1)
  point.set(y, 33)

  return { publicKey: bytesToBase64url(point), privateKey: jwk.d }
}

function base64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToBase64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 生成通知文案：标题 + 正文 */
export function buildNotificationText(
  reminderTitle: string,
  advanceLabel: string,
  lunarLabel: string | null,
  localDate: string,
): PushPayload {
  const dateText = lunarLabel ? `${localDate}（${lunarLabel}）` : localDate
  return {
    title: reminderTitle,
    body: `${advanceLabel} · ${dateText}`,
    url: '/',
    tag: `anniv-${reminderTitle}`,
  }
}