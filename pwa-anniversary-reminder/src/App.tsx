import { useState } from 'react'
import { AppShell } from './Auth'
import { ReminderList } from './ReminderList'
import { PushSettings } from './PushSettings'
import { IconCalendarHeart, IconSettings } from './icons'

/**
 * 应用根组件。
 *
 * 两个页签：纪念日 / 设置。设置里放推送开关与安装引导。
 */
export default function App() {
  const [tab, setTab] = useState<'list' | 'settings'>('list')

  return (
    <AppShell>
      {tab === 'list' ? (
        <ReminderList />
      ) : (
        <div className="app">
          <header className="header">
            <h1>设置</h1>
          </header>
          <PushSettings />
          <footer className="footer">
            <p>构建时间：{new Date(__BUILD_TIME__).toLocaleString('zh-CN', { hour12: false })}</p>
            <p>Origin: {location.origin}</p>
          </footer>
        </div>
      )}

      <nav className="tabbar">
        <button
          className={tab === 'list' ? 'tab tab-active' : 'tab'}
          onClick={() => setTab('list')}
          aria-label="纪念日"
          title="纪念日"
        >
          <IconCalendarHeart size={22} />
          <span className="tab-label">纪念日</span>
        </button>
        <button
          className={tab === 'settings' ? 'tab tab-active' : 'tab'}
          onClick={() => setTab('settings')}
          aria-label="设置"
          title="设置"
        >
          <IconSettings size={22} />
          <span className="tab-label">设置</span>
        </button>
      </nav>
    </AppShell>
  )
}