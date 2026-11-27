import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

/**
 * 入口：注册 Service Worker 并处理更新。
 *
 * 更新策略（iOS PWA 不会自动更新，必须主动触发）：
 *   - 注册时用 updateViaCache: 'none'，绕过 HTTP 缓存拿最新 sw.js
 *   - 页面每次回到前台都 reg.update() 一次
 *   - 发现新版本立即 SKIP_WAITING，接管后 reload 一次
 *
 * 这段逻辑与推送无关，但缺了它手机上会长期跑旧 SW，
 * 改了推送代码也不生效——而且从外观上完全看不出来。
 */
async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return

  // 必须在 register 之前读，否则 after controllerchange 时已经变成 true
  const hadController = !!navigator.serviceWorker.controller

  const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  reg.update().catch(() => {})

  if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' })

  reg.addEventListener('updatefound', () => {
    const installing = reg.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        installing.postMessage({ type: 'SKIP_WAITING' })
      }
    })
  })

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 首次安装不该刷新，否则会打断用户操作
    if (hadController) location.reload()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {})
  })
}

setupServiceWorker().catch((e) => {
  console.error('Service Worker 注册失败:', e)
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)