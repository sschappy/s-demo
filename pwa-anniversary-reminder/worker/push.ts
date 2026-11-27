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

/**
 * 把任意 tag 转成合法的 Web Push `Topic` 头值。
 *
 * RFC 8030 §5.4：Topic 最长 32 字符，字符集为 URL-safe base64
 * （A-Z a-z 0-9 - _）。
 *
 * 为什么要 hash 而不直接截断：
 *   `anniv-<uuid>` 截前 32 位会是 `anniv-56d0d537-56b6-4064-b088-f4b2c`，
 *   如果多条提醒的 UUID 前缀碰巧相同，它们的通知会互相替换。
 *   用 FNV-1a 做 32 位散列，取 base64url 编码的 6 个字符，
 *   碰撞概率对这个量级（几十条提醒）完全够用。
 *
 * 保留 anniv- 前缀便于在推送服务侧日志里辨认来源。
 */
export function toPushTopic(tag: string): string {
  // 纯 ASCII 且长度够短、字符集合法 → 原样使用
  if (tag.length <= 32 && /^[A-Za-z0-9_-]+$/.test(tag)) return tag

  return `anniv-${fnv1a32(tag)}`
}

/** FNV-1a 32 位散列，输出 6 字符的 base64url */
function fnv1a32(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    // FNV 质数 16777619，用移位避免 32 位溢出的精度问题
    hash = (hash + (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) >>> 0
  }
  // 32 位 → 4 字节 → base64url（去掉填充）
  const bytes = new Uint8Array([
    (hash >>> 24) & 0xff,
    (hash >>> 16) & 0xff,
    (hash >>> 8) & 0xff,
    hash & 0xff,
  ])
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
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
          // 注意：这里的 topic 会成为 HTTP 头 `Topic`，受 RFC 8030 限制：
          //   - 最多 32 个字符
          //   - 只能是 URL-safe base64 字符集
          // 超限时 APNs 直接返回 400 {"reason":"BadWebPushTopic"}，
          // 推送静默失败。payload.tag 是给人看的（用于通知聚合），
          // 可能很长（如 anniv-<uuid> 有 42 字符），所以必须转换。
          ...(payload.tag ? { topic: toPushTopic(payload.tag) } : {}),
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