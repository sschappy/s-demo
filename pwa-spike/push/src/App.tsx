import { useEffect, useState } from 'react'
import { pushSupported, sendTestPush, subscribePush } from './push-client'

/**
 * Web Push 可行性验证页。
 *
 * 这个页面的唯一目的：在真实设备（尤其是 iOS）上确认
 * 「服务器 → 推送服务 → 设备 → Service Worker → 通知栏」整条链路可用。
 *
 * 它刻意不含任何业务逻辑——没有纪念日、没有农历、没有数据库读写。
 * 一旦验证通过，这份代码就可以作为任何需要 Web Push 的项目的起点。
 *
 * 验证清单：
 *   1. HTTPS 安全上下文
 *   2. Service Worker 注册成功
 *   3. 通知权限（iOS 必须从主屏图标启动）
 *   4. VAPID 公钥能从服务端拿到
 *   5. 订阅能存进服务端数据库
 *   6. 服务端能发出推送，设备能收到
 */

type CheckState = 'pending' | 'ok' | 'fail' | 'na'

interface Check {
  key: string
  label: string
  detail: string
  state: CheckState
}

export default function App() {
  const [checks, setChecks] = useState<Check[]>([
    { key: 'https', label: 'HTTPS 安全上下文', detail: '检测中…', state: 'pending' },
    { key: 'sw', label: 'Service Worker', detail: '检测中…', state: 'pending' },
    { key: 'notify', label: '通知权限', detail: '未申请', state: 'pending' },
    { key: 'vapid', label: 'VAPID 公钥', detail: '检测中…', state: 'pending' },
    { key: 'subscribe', label: '推送订阅', detail: '未订阅', state: 'pending' },
  ])

  const [standalone, setStandalone] = useState(false)
  const [isIOS, setIsIOS] = useState(false)
  const [swVersion, setSwVersion] = useState('检查中…')
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastResult, setLastResult] = useState<{ ok: boolean; message: string } | null>(null)

  function update(key: string, patch: Partial<Check>) {
    setChecks((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)))
  }

  useEffect(() => {
    const ios =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    setIsIOS(ios)

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    setStandalone(isStandalone)

    // 1. HTTPS
    const isHttps = location.protocol === 'https:' || location.hostname === 'localhost'
    update('https', {
      state: isHttps ? 'ok' : 'fail',
      detail: isHttps
        ? `${location.protocol}//${location.host}`
        : '必须是 HTTPS，否则推送与 PWA 都不可用',
    })

    // 2. Service Worker + 版本
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data?.type === 'SW_VERSION') setSwVersion(e.data.version)
      })
      navigator.serviceWorker.getRegistration('/sw.js').then((reg) => {
        update('sw', {
          state: reg ? 'ok' : 'fail',
          detail: reg ? '已注册' : '未注册，请刷新页面',
        })
        const worker = reg?.active
        if (!worker) return
        const channel = new MessageChannel()
        channel.port1.onmessage = (e) => {
          if (e.data?.type === 'SW_VERSION') setSwVersion(e.data.version)
        }
        worker.postMessage({ type: 'GET_VERSION' }, [channel.port2])
        setTimeout(() => setSwVersion((v) => (v === '检查中…' ? '已激活（版本未知）' : v)), 3000)
      })
    } else {
      update('sw', { state: 'fail', detail: '浏览器不支持 Service Worker' })
    }

    // 3. 通知权限
    //
    // iOS 的关键规则：Notification / PushManager 只存在于「已添加到主屏幕、
    // 且从主屏图标启动」的独立窗口。Safari 标签页里这两个 API 根本不存在。
    // 必须区分「平台不支持」和「还没安装」，否则会误导使用者。
    if ('Notification' in window) {
      const p = Notification.permission
      update('notify', {
        state: p === 'granted' ? 'ok' : 'pending',
        detail:
          p === 'granted' ? '已授权' : p === 'denied' ? '已被拒绝（需在系统设置里重置）' : '未申请',
      })
    } else if (ios) {
      update('notify', {
        state: 'na',
        detail: isStandalone
          ? '独立窗口里仍无通知 API，请确认 iOS ≥ 16.4'
          : '需要先「添加到主屏幕」，再从主屏图标打开',
      })
    } else {
      update('notify', { state: 'na', detail: '此浏览器不支持通知' })
    }

    // 4. VAPID 公钥
    fetch('/api/push/public-key', { cache: 'no-store' })
      .then(async (r) => {
        const data = (await r.json()) as { ok?: boolean; publicKey?: string }
        if (r.ok && data.publicKey) {
          update('vapid', {
            state: 'ok',
            detail: `${data.publicKey.slice(0, 16)}… (${data.publicKey.length} 字符)`,
          })
        } else {
          update('vapid', { state: 'fail', detail: `HTTP ${r.status}，服务端未配置密钥` })
        }
      })
      .catch((e) => update('vapid', { state: 'fail', detail: `请求失败: ${e.message}` }))
  }, [])

  async function handleSubscribe() {
    setBusy(true)
    setLastResult(null)
    const out = await subscribePush()
    setBusy(false)
    if (!out.ok) {
      setLastResult({ ok: false, message: out.message })
      update('subscribe', { state: 'fail', detail: out.message })
      return
    }
    setSubscriptionId(out.subscriptionId)
    update('subscribe', { state: 'ok', detail: `已保存 (${out.subscriptionId.slice(0, 8)}…)` })
    setLastResult({ ok: true, message: '订阅已保存到服务端数据库' })
  }

  async function handleTest() {
    if (!subscriptionId) return
    setBusy(true)
    setLastResult(null)
    const out = await sendTestPush(subscriptionId)
    setBusy(false)
    setLastResult(out)
  }

  const okCount = checks.filter((c) => c.state === 'ok').length
  const failCount = checks.filter((c) => c.state === 'fail').length
  const canPush = pushSupported()

  return (
    <div className="app">
      <header className="header">
        <h1>Web Push 验证</h1>
        <p className="subtitle">服务器 → 推送服务 → 设备 → 通知栏</p>
      </header>

      <div className={`summary ${failCount > 0 ? 'summary-warn' : 'summary-ok'}`}>
        {failCount > 0 ? `${failCount} 项异常` : `${okCount} 项通过`}
        {standalone && <span className="badge">已安装到主屏</span>}
      </div>

      {!standalone && isIOS && (
        <div className="hint">
          <strong>还需要一步：添加到主屏幕</strong>
          <p>
            1. 点 Safari 的<strong>「共享」</strong>按钮（底部方框带向上箭头 ⌃，不是文字「分享」）
          </p>
          <p>2. 在菜单里下滑，找到「添加到主屏幕」</p>
          <p>3. 从主屏的图标打开</p>
          <p className="hint-note">
            iOS 的规则：只有从主屏图标打开的窗口才有推送能力，Safari 标签页里永远没有。
          </p>
        </div>
      )}

      <ul className="checks">
        {checks.map((c) => (
          <li key={c.key} className={`check check-${c.state}`}>
            <span className="icon" aria-hidden>
              {c.state === 'ok' ? '✓' : c.state === 'fail' ? '✕' : c.state === 'na' ? '—' : '…'}
            </span>
            <div className="body">
              <div className="label">{c.label}</div>
              <div className="detail">{c.detail}</div>
            </div>
          </li>
        ))}
      </ul>

      <section className="push-box">
        <div className="push-head">
          <span className="push-title">远程推送</span>
          <span className={`push-badge ${canPush ? 'push-badge-ok' : 'push-badge-na'}`}>
            {canPush ? '可用' : '不可用'}
          </span>
        </div>
        <p className="push-desc">
          下面这条通知由服务器加密后经推送服务送达，不是设备本地弹出的。
        </p>

        {!canPush && (
          <p className="push-note">
            当前窗口没有 PushManager。iOS 需要先「添加到主屏幕」，再从主屏图标打开。
          </p>
        )}

        <div className="push-actions">
          <button className="btn btn-secondary" onClick={handleSubscribe} disabled={!canPush || busy}>
            ① 订阅推送
          </button>
          <button
            className="btn btn-secondary"
            onClick={handleTest}
            disabled={!subscriptionId || busy}
          >
            ② 发送测试推送
          </button>
        </div>

        {lastResult && (
          <p className={`push-status ${lastResult.ok ? 'push-status-ok' : 'push-status-fail'}`}>
            {lastResult.ok ? '✓ ' : '✕ '}
            {lastResult.message}
          </p>
        )}
        {busy && <p className="push-status push-status-busy">处理中…</p>}
      </section>

      <footer className="footer">
        <p>构建时间：{new Date(__BUILD_TIME__).toLocaleString('zh-CN', { hour12: false })}</p>
        <p>SW 版本：{swVersion}</p>
        <p>Origin: {location.origin}</p>
      </footer>
    </div>
  )
}