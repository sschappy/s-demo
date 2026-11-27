/**
 * GET /api/push/public-key
 *
 * 返回 VAPID 公钥，供浏览器调用 pushManager.subscribe 时使用。
 *
 * 公钥本来就是公开的（它会被写进每个推送请求头里），
 * 但仍然从 secret 读，避免「代码里的常量」与「实际签名用的私钥」对不上——
 * 这是曾经最容易出的一类错：公钥换了私钥没换，推送静默失败。
 */

import type { Env } from '../_lib/env'
import { fail, json } from '../_lib/http'

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const publicKey = env.VAPID_PUBLIC_KEY
  if (!publicKey) {
    return fail('服务端未配置 VAPID_PUBLIC_KEY', 500, 'vapid_unconfigured')
  }
  return json({
    ok: true,
    publicKey,
    subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
  })
}