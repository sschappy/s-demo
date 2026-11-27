import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildNotificationText, generateVapidKeys, sendPush } from '../worker/push'

/** 生成一枚「浏览器订阅」，p256dh 是 65 字节未压缩点 */
async function makeSubscription() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey)
  const x = b64uToBytes(jwk.x!)
  const y = b64uToBytes(jwk.y!)
  const point = new Uint8Array(65)
  point[0] = 4
  point.set(x, 1)
  point.set(y, 33)
  const auth = crypto.getRandomValues(new Uint8Array(16))
  return {
    endpoint: 'https://web.push.apple.com/abc123',
    p256dh: bytesToB64u(point),
    auth: bytesToB64u(auth),
  }
}

function b64uToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToB64u(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

describe('VAPID 密钥生成', () => {
  it('公钥是 65 字节，首字节为 0x04', async () => {
    const keys = await generateVapidKeys()
    const pub = b64uToBytes(keys.publicKey)
    expect(pub.length).toBe(65)
    expect(pub[0]).toBe(4)
  })

  it('私钥非空且每次生成不同', async () => {
    const a = await generateVapidKeys()
    const b = await generateVapidKeys()
    expect(a.privateKey.length).toBeGreaterThan(20)
    expect(a.privateKey).not.toBe(b.privateKey)
    expect(a.publicKey).not.toBe(b.publicKey)
  })

  it('生成的密钥能用于实际加密（自洽性）', async () => {
    const vapid = await generateVapidKeys()
    const sub = await makeSubscription()
    const captured: RequestInit[] = []
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      captured.push(init)
      return new Response(null, { status: 201 })
    })
    const r = await sendPush(
      { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      { title: 't', body: 'b' },
      { subject: 'mailto:a@b.c', ...vapid },
    )
    expect(r.ok).toBe(true)
    expect(captured).toHaveLength(1)
  })
})

describe('sendPush 结果分类', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function setup() {
    const vapid = await generateVapidKeys()
    const sub = await makeSubscription()
    return {
      vapid,
      sub: { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      vapidCfg: { subject: 'mailto:a@b.c', ...vapid },
    }
  }

  it('2xx 视为成功', async () => {
    const { sub, vapidCfg } = await setup()
    for (const status of [200, 201, 202]) {
      vi.stubGlobal('fetch', async () => new Response(null, { status }))
      const r = await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
      expect(r.ok, `status ${status}`).toBe(true)
    }
  })

  it('404 标记为 gone（订阅不存在）', async () => {
    const { sub, vapidCfg } = await setup()
    vi.stubGlobal('fetch', async () => new Response('not found', { status: 404 }))
    const r = await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.gone).toBe(true)
      expect(r.status).toBe(404)
    }
  })

  it('410 标记为 gone（订阅已注销）', async () => {
    const { sub, vapidCfg } = await setup()
    vi.stubGlobal('fetch', async () => new Response(null, { status: 410 }))
    const r = await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.gone).toBe(true)
  })

  it('500 不是 gone（临时故障，下次重试）', async () => {
    const { sub, vapidCfg } = await setup()
    vi.stubGlobal('fetch', async () => new Response('server error', { status: 500 }))
    const r = await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.gone).toBe(false)
      expect(r.status).toBe(500)
      expect(r.error).toContain('server error')
    }
  })

  it('网络异常不抛异常', async () => {
    const { sub, vapidCfg } = await setup()
    vi.stubGlobal('fetch', async () => {
      throw new Error('connection reset')
    })
    const r = await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.gone).toBe(false)
      expect(r.error).toContain('connection reset')
    }
  })

  it('订阅密钥损坏时返回错误而不是抛异常', async () => {
    const { vapidCfg } = await setup()
    const r = await sendPush(
      { endpoint: 'https://web.push.apple.com/x', p256dh: 'bad', auth: 'bad' },
      { title: 't', body: 'b' },
      vapidCfg,
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.gone).toBe(false)
  })

  it('发送的请求头包含 VAPID 授权与加密标识', async () => {
    const { sub, vapidCfg } = await setup()
    let captured: RequestInit | undefined
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      captured = init
      return new Response(null, { status: 201 })
    })
    await sendPush(sub, { title: 't', body: 'b' }, vapidCfg)
    const headers = captured!.headers as Record<string, string>
    expect(headers.authorization).toMatch(/^vapid t=/)
    expect(headers['content-encoding']).toBe('aes128gcm')
    expect(captured!.method).toBe('POST')
  })
})

describe('通知文案', () => {
  it('公历提醒不含农历标注', () => {
    const p = buildNotificationText('结婚纪念日', '还有 3 天', null, '2025-06-01')
    expect(p.title).toBe('结婚纪念日')
    expect(p.body).toBe('还有 3 天 · 2025-06-01')
  })

  it('农历提醒附带农历日期', () => {
    const p = buildNotificationText('生日', '就是今天', '闰六月初一', '2025-07-25')
    expect(p.body).toBe('就是今天 · 2025-07-25（闰六月初一）')
  })

  it('同标题使用相同 tag 以合并通知', () => {
    const a = buildNotificationText('生日', '还有 1 天', null, '2025-06-01')
    const b = buildNotificationText('生日', '就是今天', null, '2025-06-02')
    expect(a.tag).toBe(b.tag)
  })
})