/**
 * 会话：口令登录 + HMAC 签名 Cookie。
 *
 * 为什么不用 Cloudflare Access：Access 在「添加到主屏幕」的独立窗口里
 * OAuth 跳转与 Cookie 持久化有摩擦，会话过期后体验很差。自己实现
 * 一个签名 Cookie 更可控。
 *
 * Cookie 结构：<base64url(payload)>.<base64url(hmac)>
 * payload = { uid: 用户 id, exp: 过期时间戳 }
 *
 * uid 必须进 payload：多用户下服务端要能从 Cookie 反推「这是谁」，
 * 才能按归属过滤数据。少了它，所有人都只能共享同一份数据。
 */

const COOKIE_NAME = 'anniv_session'
/** 会话有效期：30 天 */
const SESSION_TTL_MS = 30 * 86400000

export interface SessionPayload {
  /** 用户 id */
  uid: string
  /** 过期时间戳（毫秒） */
  exp: number
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/** 常量时间比较，避免时序攻击 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** 生成会话 Cookie 值 */
export async function createSessionCookie(
  secret: string,
  nowMs: number,
  userId: string,
): Promise<string> {
  const payload = JSON.stringify({ uid: userId, exp: nowMs + SESSION_TTL_MS })
  const payloadB64 = b64urlEncode(new TextEncoder().encode(payload))
  const key = await hmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64))
  return `${payloadB64}.${b64urlEncode(new Uint8Array(sig))}`
}

/**
 * 校验会话 Cookie。
 *
 * 成功返回 payload（含 uid），任何异常一律返回 null。
 * 签名无效、过期、格式错、缺 uid —— 全部当作未登录。
 */
export async function verifySessionCookie(
  cookieValue: string | null,
  secret: string,
  nowMs: number,
): Promise<SessionPayload | null> {
  if (!cookieValue) return null
  const dot = cookieValue.lastIndexOf('.')
  if (dot <= 0) return null
  const payloadB64 = cookieValue.slice(0, dot)
  const sigB64 = cookieValue.slice(dot + 1)

  const key = await hmacKey(secret)
  let valid: boolean
  try {
    valid = await crypto.subtle.verify(
      'HMAC',
      key,
      // b64urlDecode 返回的 Uint8Array 底层可能是 ArrayBufferLike，
      // 与 BufferSource 要求的 ArrayBuffer 不完全兼容，这里显式转一次
      b64urlDecode(sigB64) as unknown as BufferSource,
      new TextEncoder().encode(payloadB64),
    )
  } catch {
    return null
  }
  if (!valid) return null

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(payloadB64)))
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null) return null

  const { uid, exp } = payload as { uid?: unknown; exp?: unknown }
  if (typeof uid !== 'string' || !uid) return null
  if (typeof exp !== 'number' || exp <= nowMs) return null

  return { uid, exp }
}

/** 从 Cookie 头中取出指定名字的值 */
export function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

/** 构造 Set-Cookie 头 */
export function buildSessionSetCookie(value: string, secure: boolean): string {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** 构造清除 Cookie 的头 */
export function buildClearCookie(secure: boolean): string {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0']
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export { COOKIE_NAME }

/** 常量时间比较口令（仅用于 cron token 这类等长密钥比较） */
export function passphraseMatches(input: string, expected: string): boolean {
  return timingSafeEqual(input, expected)
}