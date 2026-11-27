# 更新与部署说明

## 部署

```bash
cd D:/code/s-demo/pwa-anniversary-reminder
npm run deploy
```

做的事：检查凭据 → 构建 → 清理产物中的杂项 → 上传到 Pages → 打印地址。

**注意**：`npm run deploy` 内部用的是 `wrangler pages deploy`，不是 `wrangler deploy`。
后者会把项目当成 Worker 部署到 `xxx.workers.dev`，而本机网络无法访问该域名。
如果 `package.json` 的 deploy 脚本被改回 `wrangler deploy`，部署会失败并自动生成
`wrangler.jsonc` 和 `dist/wrangler.json`，后者还会被公开上传。

## 部署后如何让 iPhone 上的 PWA 更新

### 核心事实

| 层面 | 行为 |
|---|---|
| Cloudflare Pages | `cache-control: max-age=0, must-revalidate`，服务器不缓存旧文件 |
| 页面 JS/CSS | 文件名带 hash（如 `index-B-u0iwuA.js`），内容变则文件名变 |
| Service Worker | 浏览器按字节比对 `sw.js`，内容一变就触发更新流程 |
| iOS PWA | **不会自动更新**，需要页面主动触发检查 |

### 你只需要做一件事

**从主屏图标打开应用 → 切到后台 → 切回前台。**

`src/main.tsx` 监听了 `visibilitychange`，切回前台时会：
1. `reg.update()` 拉取最新 `sw.js`
2. 发现新版本 → 发送 `SKIP_WAITING` 立即接管
3. 触发 `controllerchange` → `location.reload()` 刷新页面

### 如何确认更新成功

看页面**底部**：

```
构建时间：2026/11/27 11:14:22   ← 每次部署会变
SW 版本：v3-2026-11-27          ← 来自 sw.js 里的 SW_VERSION 常量
Origin: https://anniversary-7uy.pages.dev
```

构建时间变化 = JS 已更新。SW 版本变化 = Service Worker 已更新。

### 兜底手段（按顺序试）

1. 从多任务里彻底划掉应用，重新打开
2. 删除主屏图标，重新「添加到主屏幕」
   - ⚠️ 会丢失通知授权，需要重新授权
3. Safari 设置 → 清除历史记录与网站数据

## 修改 `sw.js` 时必做

改动 `public/sw.js` 时，**必须同步更新文件顶部的版本号**：

```js
const SW_VERSION = 'v4-2026-12-01'  // ← 改这里
```

这个版本号会：
- 显示在页面底部，方便确认当前生效的版本
- 用于 `activate` 时清理不匹配的旧缓存（`anniv-*`）

虽然浏览器是按字节比对决定是否更新，但显式版本号让你能一眼看出手机上是哪个版本。

## 已知的部署坑（都踩过）

| 现象 | 原因 | 处理 |
|---|---|---|
| 部署报 `No access to the specified resource` | wrangler 把 Pages 委派给 Workers 部署 | 建项目时加 `--force`（只需一次） |
| `dist/wrangler.json` 被公开访问 | wrangler 自动注入且一起上传 | `deploy.mjs` 已自动清理；必要时删项目重建 |
| `There is a deploy configuration at .wrangler/deploy/config.json` | 上次委派失败的残留 | `rm -rf .wrangler` |
| `Missing production branch` | 新版 `pages project create` 要求指定分支 | 加 `--production-branch=master` |
| 页面底部 SW 版本显示"未激活" | SW 首次安装尚未 activate，或截图时机太早 | 正常现象，从主屏打开后会显示真实版本 |