import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

/**
 * 注册 Service Worker 并处理更新。
 *
 * 关键点：iOS PWA 的更新不会自动发生，需要三件事配合：
 *   1. 页面加载时主动调用 registration.update()（绕过浏览器对 sw.js 的节流缓存）
 *   2. 发现 waiting 状态的新 SW 就发 SKIP_WAITING 让它立刻接管
 *   3. 监听 controllerchange → 说明新 SW 已接管，刷新页面以加载新的 JS/CSS
 *
 * 这套逻辑在 iOS 16.4+ 的主屏 PWA 里实测有效；如果不做，用户可能要
 * 关闭再打开七八次才会看到新版本。
 */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      // 记录注册前是否已受 SW 控制：首次安装时为 false，不需要刷新
      const hadController = !!navigator.serviceWorker.controller

      const reg = await navigator.serviceWorker.register('/sw.js', {
        // 每次加载都检查更新，不用 HTTP 缓存里的旧 sw.js
        updateViaCache: 'none',
      })

      // 主动检查一次更新
      reg.update().catch(() => {})

      // 已有 waiting 的新版本，让它立刻接管
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' })
      }

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            // 有新版本就绪，通知它接管
            installing.postMessage({ type: 'SKIP_WAITING' })
          }
        })
      })

      // 新 SW 接管后刷新一次，让页面用上新的资源
      let refreshing = false
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return
        refreshing = true
        // 只在原本就有 controller 时刷新，避免首次安装时多余刷新
        if (hadController) location.reload()
      })
    } catch (e) {
      console.error('Service Worker 注册失败:', e)
    }
  })

  // 每次回到前台都检查一次更新（iOS 从主屏切回来时触发）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      navigator.serviceWorker.getRegistration().then((reg) => {
        reg?.update().catch(() => {})
      })
    }
  })
}