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
 * 什么时候出现：服务端没配 LOGIN_PASSPHRASE / SESSION_SECRET。
 * 这时任何口令都登不进去，必须先在 Cloudflare 上配 secret。
 */
export function UnconfiguredView() {
  return (
    <div className="app">
      <header className="header">
        <h1>纪念日提醒</h1>
        <p className="subtitle">还差一步配置</p>
      </header>

      <div className="hint">
        <strong>服务端缺少必需的密钥</strong>
        <p>在项目目录下运行以下命令，然后重新部署：</p>
        <pre className="code-block">{`npm run setup`}</pre>
        <p className="hint-note">
          它会生成登录口令、会话密钥、cron token，并写入 Cloudflare Pages secret。
        </p>
      </div>
    </div>
  )
}

/** 应用外壳：检查会话状态 */
export function AppShell({ children }: { children?: React.ReactNode }) {
  const [state, setState] = useState<'loading' | 'login' | 'ready' | 'unconfigured'>('loading')
  const [loggedIn, setLoggedIn] = useState(false)

  useEffect(() => {
    getSession()
      .then((s) => {
        if (!s.configured) {
          setState('unconfigured')
          return
        }
        setLoggedIn(s.authenticated)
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
          setLoggedIn(true)
          setState('ready')
        }}
      />
    )
  }

  return (
    <>
      {children}
      {loggedIn && <LogoutButton onDone={() => { setLoggedIn(false); setState('login') }} />}
    </>
  )
}

function LogoutButton({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="logout-btn"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await logout()
        } finally {
          onDone()
        }
      }}
    >
      {busy ? '退出中…' : '退出登录'}
    </button>
  )
}