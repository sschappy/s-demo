/**
 * Service Worker：接收推送、处理点击、支持版本更新。
 *
 * 刻意不用 Workbox：我们不需要离线预缓存，只需要推送通道。
 *
 * 更新策略（重要）：
 *   本 SW 不做静态资源缓存，所以页面内容永远走网络（Pages 已设
 *   max-age=0, must-revalidate）。SW 自身会被浏览器按字节比对，
 *   内容一变就会触发 install → waiting。
 *   这里用 skipWaiting + clients.claim 立即接管，
 *   并由页面层监听 controllerchange 后自动刷新。
 */

/** 版本号：改动 sw.js 时同步更新，便于在控制台确认当前生效版本 */
const SW_VERSION = 'v5-2026-11-27'

self.addEventListener('install', () => {
  // 立即接管，不等旧 SW 退出
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // 清理我们不用的旧缓存（防止早期版本留下的残渣）
      if (self.caches) {
        const names = await caches.keys()
        await Promise.all(
          names.filter((n) => n.startsWith('anniv-') && !n.includes(SW_VERSION)).map((n) => caches.delete(n)),
        )
      }
      await self.clients.claim()
      // 通知所有已打开的窗口：新版本已接管
      const clients = await self.clients.matchAll({ type: 'window' })
      for (const client of clients) {
        client.postMessage({ type: 'SW_ACTIVATED', version: SW_VERSION })
      }
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
  if (event.data?.type === 'GET_VERSION') {
    const reply = { type: 'SW_VERSION', version: SW_VERSION }
    // 关键：页面是通过 MessageChannel 传了一个 port 进来的，
    // 必须回在这个 port 上；用 event.source 会发到另一个通道，页面收不到。
    const port = event.ports && event.ports[0]
    if (port) {
      port.postMessage(reply)
    } else if (event.source && 'postMessage' in event.source) {
      // 没有 port 时退回 source 通道，页面另外监听了 navigator.serviceWorker 'message'
      event.source.postMessage(reply)
    }
  }
})

self.addEventListener('push', (event) => {
  let payload = {
    title: '纪念日提醒',
    body: '有新的提醒',
    url: '/',
    tag: 'anniv',
  }

  if (event.data) {
    // 显式用 TextDecoder('utf-8') 解码，而不是 event.data.text() / .json()。
    //
    // 这是「确定性优先」的选择，不是修 bug：规范里 .text()/.json() 本来就
    // 应按 UTF-8 解码，iOS 的表现也正确。自己拿 arrayBuffer 再显式指定
    // UTF-8，只是把隐式行为写死，避免不同 WebKit 版本间的差异带来不确定性。
    // 成本为零，且正文里含中文与 emoji 时更容易排查。
    try {
      const bytes = event.data.arrayBuffer()
      const text = new TextDecoder('utf-8').decode(bytes)
      const parsed = JSON.parse(text)
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
        tag: parsed.tag || payload.tag,
      }
    } catch {
      // 非 JSON：再按纯文本兜底（同样用显式 UTF-8 解码）
      try {
        const text = new TextDecoder('utf-8').decode(event.data.arrayBuffer())
        if (text) payload.body = text
      } catch {
        /* 保持默认文案 */
      }
    }
  }

  event.waitUntil(
    (async () => {
      // 必须保证 showNotification 一定成功，否则 iOS 会把这次 push 记为失败，
      // 连续失败会撤销整个订阅——之后所有推送都静默消失。
      // 所以：先试完整选项，失败再退到最小选项，保证一定弹得出来。
      try {
        await self.registration.showNotification(payload.title, {
          body: payload.body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-180.png',
          tag: payload.tag,
          renotify: true,
          data: { url: payload.url },
        })
      } catch {
        // 最小选项兜底：iOS 某些版本对 renotify / badge 较挑剔
        try {
          await self.registration.showNotification(payload.title, {
            body: payload.body,
            data: { url: payload.url },
          })
        } catch {
          // 连最小选项都失败，至少让 waitUntil 正常结束，别把订阅拖死
        }
      }
    })(),
  )
})

/**
 * 订阅被系统轮换时自动续订并重新上报。
 *
 * iOS 会静默更换 endpoint（例如系统更新、长期未用后恢复）。
 * 不处理的话，数据库里留的是失效地址，之后推送全部 410，
 * 订阅就这样无声无息地死掉——这是最难察觉的一类故障。
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        // event.newSubscription 只有部分浏览器提供，没有就用旧订阅的选项重订
        const sub =
          event.newSubscription ||
          (await self.registration.pushManager.subscribe(
            event.oldSubscription
              ? {
                  userVisibleOnly: true,
                  applicationServerKey: event.oldSubscription.options.applicationServerKey,
                }
              : { userVisibleOnly: true },
          ))

        const json = sub.toJSON()
        if (!json.endpoint || !json.keys) return

        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            userAgent: 'sw-pushsubscriptionchange',
          }),
        })
      } catch {
        // 续订失败只能等用户下次打开应用时重新订阅
      }
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || '/'

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      // 已有窗口就聚焦它，避免重复开窗
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus()
          if ('navigate' in client) await client.navigate(target)
          return
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target)
    })(),
  )
})