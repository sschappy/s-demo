import { useEffect, useState } from 'react'
import { ApiError, getSession, login, logout } from './api-client'

/** 登录页 */
export function LoginView({ onSuccess }: { onSuccess: () => void }) {
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!passphrase.trim()) {
      setError('请输入口令')
      return
    }
    setBusy(true)
    setError('')
    try {
      await login(passphrase)
      onSuccess()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <header className="header">
        <h1>纪念日提醒</h1>
        <p className="subtitle">请输入口令</p>
      </header>

      <form onSubmit={submit} className="login-form">
        <input
          type="password"
          className="input"
          placeholder="口令"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          autoComplete="current-password"
          disabled={busy}
        />
        {error && <p className="form-error">{error}</p>}
        <button className="btn" type="submit" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  )
}

/**
 * 首次配置引导。
 *
 * 什么时候出现：服务端没有 SESSION_SECRET，或 users 表里还没有任何用户。
 * 这两种情况下任何口令都登不进去，必须先在 Cloudflare 上配 secret / 建用户。
 */
export function UnconfiguredView() {
  return (
    <div className="app">
      <header className="header">
        <h1>纪念日提醒</h1>
        <p className="subtitle">还差一步配置</p>
      </header>

      <div className="hint">
        <strong>服务端还没准备好</strong>
        <p>在项目目录下运行（需要有 Cloudflare 凭据）：</p>
        <pre className="code-block">{`npm run setup
npm run db:migrate:remote
npm run add-user -- --label me`}</pre>
        <p className="hint-note">
          setup 生成会话密钥与 VAPID 密钥；add-user 会创建一个账号并打印登录口令。
        </p>
      </div>
    </div>
  )
}

/** 应用外壳：检查会话状态 */
export function AppShell({ children }: { children?: React.ReactNode }) {
  const [state, setState] = useState<'loading' | 'login' | 'ready' | 'unconfigured'>('loading')
  const [userLabel, setUserLabel] = useState<string | null>(null)

  useEffect(() => {
    getSession()
      .then((s) => {
        if (!s.configured) {
          setState('unconfigured')
          return
        }
        setUserLabel(s.user?.label ?? null)
        setState(s.authenticated ? 'ready' : 'login')
      })
      .catch(() => setState('login'))
  }, [])

  if (state === 'loading') {
    return (
      <div className="app">
        <p className="loading">加载中…</p>
      </div>
    )
  }

  if (state === 'unconfigured') return <UnconfiguredView />

  if (state === 'login') {
    return (
      <LoginView
        onSuccess={() => {
          // 登录后重新拉一次，拿到用户名用于展示
          getSession()
            .then((s) => setUserLabel(s.user?.label ?? null))
            .catch(() => {})
          setState('ready')
        }}
      />
    )
  }

  return (
    <>
      {children}
      {/* 退出按钮放在内容流末尾而不是 fixed 浮层，见样式注释 */}
      <div className="logout-wrap">
        <LogoutButton
          label={userLabel}
          onDone={() => {
            setUserLabel(null)
            setState('login')
          }}
        />
      </div>
    </>
  )
}

function LogoutButton({ label, onDone }: { label: string | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="logout-btn"
      disabled={busy}
      title={label ? `当前：${label}` : undefined}
      onClick={async () => {
        setBusy(true)
        try {
          await logout()
        } finally {
          onDone()
        }
      }}
    >
      {busy ? '退出中…' : label ? `退出（${label}）` : '退出登录'}
    </button>
  )
}