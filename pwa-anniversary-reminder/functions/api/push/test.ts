/**
 * POST /api/push/test
 *
 * 给「某一条已保存的订阅」发一条测试推送。
 *
 * 权限模型：必须显式指定 subscriptionId（UUID），且该订阅必须属于当前登录用户。
 * 不支持「发给全部」——那样等于把测试端点变成群发器。
 *
 * 归属校验为什么重要：不加 owner_id 条件时，登录用户只要拿到别人的
 * subscriptionId，就能往对方设备推任意内容。
 *
 * 这个端点的唯一目的是验证「服务器 → 推送服务 → 设备」这条链路，
 * 验证通过后可以删掉，也可以在开发模式下保留。
 */

import type { Env } from '../_lib/env'
import { fail, isNonEmptyString, json, readJson } from '../_lib/http'
import { requireSession } from '../_lib/auth-middleware'
import { sendPush } from '../../../worker/push'

interface TestPushBody {
  subscriptionId?: unknown
  title?: unknown
  body?: unknown
}

interface SubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireSession(request, env)
  if (!auth.ok || !auth.uid) return fail(auth.reason || '未登录', 401, 'unauthorized')

  const body = (await readJson<TestPushBody>(request)) ?? {}
  if (!isNonEmptyString(body.subscriptionId)) {
    return fail('缺少 subscriptionId', 400, 'bad_subscription_id')
  }

  const vapidPrivateKey = env.VAPID_PRIVATE_KEY
  const vapidPublicKey = env.VAPID_PUBLIC_KEY
  if (!vapidPrivateKey || !vapidPublicKey) {
    return fail('服务端未配置 VAPID 密钥', 500, 'vapid_unconfigured')
  }

  // owner_id 条件保证：别人的 subscriptionId 查不到 → 404
  const sub = await env.DB.prepare(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE id = ? AND owner_id = ?',
  )
    .bind(body.subscriptionId, auth.uid)
    .first<SubscriptionRow>()

  if (!sub) return fail('订阅不存在', 404, 'subscription_not_found')

  const at = new Date().toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
  })

  const result = await sendPush(
    { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
    {
      title: isNonEmptyString(body.title) ? body.title : '远程推送验证',
      body: isNonEmptyString(body.body)
        ? body.body
        : `这条通知由服务器发出 · ${at}`,
      url: '/',
      tag: 'anniv-spike',
    },
    {
      subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
      publicKey: vapidPublicKey,
      privateKey: vapidPrivateKey,
    },
  )

  if (result.ok) {
    // 把推送服务的原始状态码带回去：APNs 成功是 201（已接收待投递），
    // 这比单纯的 true 更有诊断价值——「已接收」和「已显示」是两件事。
    return json({ ok: true, delivered: true, apnsStatus: result.status })
  }

  // 404/410：订阅已失效，顺手清掉，避免后续 cron 反复重试
  if (result.gone) {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run()
    return json(
      {
        ok: false,
        gone: true,
        status: result.status,
        error: '订阅已失效（设备撤销了通知权限或重装过），已从数据库删除，请在手机上重新订阅',
      },
      410,
    )
  }

  return json(
    { ok: false, gone: false, status: result.status, error: result.error },
    502,
  )
}