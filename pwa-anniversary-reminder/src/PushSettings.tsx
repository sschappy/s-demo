import { useEffect, useState } from 'react'
import { ApiError, sendTestPush } from './api-client'
import {
  hasSubscription,
  notificationPermission,
  pushSupported,
  reSyncSubscription,
  subscribePush,
} from './push-client'

/**
 * 推送设置区。
 *
 * iOS 上最容易困惑的地方：Safari 标签页里根本没有 Notification / PushManager，
 * 必须「添加到主屏幕」并从主屏图标启动。所以这里要能区分
 * 「平台不支持」「没安装」「没授权」「已就绪」四种状态。
 */
export function PushSettings() {
  const [supported, setSupported] = useState(false)
  const [subscribed, setSubscribed] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    'unsupported',
  )
  const [standalone, setStandalone] = useState(false)
  const [isIOS, setIsIOS] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null)

  async function refresh() {
    setSupported(pushSupported())
    setPermission(notificationPermission())
    const has = await hasSubscription()
    setSubscribed(has)
    // 页面刷新后服务端 id 不在内存里，重新上报一次拿回来
    if (has) setSubscriptionId(await reSyncSubscription())
    setStandalone(
      window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true,
    )
  }

  useEffect(() => {
    setIsIOS(
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    )
    void refresh()
  }, [])

  async function handleSubscribe() {
    setBusy(true)
    setMessage(null)
    const out = await subscribePush()
    setBusy(false)
    if (!out.ok) {
      setMessage({ ok: false, text: out.message })
      return
    }
    setSubscriptionId(out.subscriptionId)
    setMessage({ ok: true, text: '推送已开启，到期时会收到通知' })
    await refresh()
  }

  async function handleTest() {
    if (!subscriptionId) return
    setBusy(true)
    setMessage(null)
    try {
      const r = await sendTestPush(subscriptionId)
      setMessage({ ok: true, text: `测试推送已发出（推送服务返回 ${r.apnsStatus}），几秒后应收到` })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError ? e.message : '发送失败' })
    } finally {
      setBusy(false)
    }
  }

  // iOS 且不在独立窗口 → 说明还没安装，给出安装引导
  const needsInstall = isIOS && !standalone

  return (
    <section className="push-settings">
      <h2 className="section-title">通知设置</h2>

      <div className="push-status-row">
        <span className={`dot ${subscribed ? 'dot-ok' : 'dot-off'}`} />
        <span>
          {subscribed
            ? '推送已开启'
            : needsInstall
              ? '需要先添加到主屏幕'
              : supported
                ? '推送未开启'
                : '此环境不支持推送'}
        </span>
      </div>

      {needsInstall && (
        <div className="hint">
          <strong>还需要一步：添加到主屏幕</strong>
          <p>1. 点 Safari 底部的「共享」按钮（方框带向上箭头 ⌃，不是文字「分享」）</p>
          <p>2. 在菜单里下滑，找到「添加到主屏幕」</p>
          <p>3. 从主屏的「纪念日」图标打开</p>
          <p className="hint-note">
            iOS 的规则：只有从主屏图标打开的窗口才有通知能力，Safari 标签页里永远没有。
          </p>
        </div>
      )}

      {!supported && isIOS && standalone && (
        <p className="form-hint">
          独立窗口里仍无推送 API，请确认 iOS 版本 ≥ 16.4。
        </p>
      )}

      {permission === 'denied' && (
        <p className="form-hint">
          通知权限已被拒绝。请到 系统设置 → 通知 → 纪念日 里重新开启。
        </p>
      )}

      {!subscribed && supported && (
        <button className="btn" onClick={handleSubscribe} disabled={busy}>
          {busy ? '开启中…' : '开启推送通知'}
        </button>
      )}

      {subscribed && subscriptionId && (
        <button className="btn btn-ghost" onClick={handleTest} disabled={busy}>
          {busy ? '发送中…' : '发送一条测试通知'}
        </button>
      )}

      {message && (
        <p className={message.ok ? 'form-hint' : 'form-error'}>{message.text}</p>
      )}
    </section>
  )
}