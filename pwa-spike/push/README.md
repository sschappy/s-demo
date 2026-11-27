# Web Push 可行性验证

> 属于 [`pwa-spike`](../) 集合。独立依赖、独立部署、可单独复制使用。

**验证目标**：能不能从一个 Cloudflare 上的服务端，把通知送到 iPhone 的通知栏？

**结论：能。** 2026-11-27 在 iPhone（iOS 18.7 / Safari 27.2）实测通过——
Cloudflare Functions 发出的推送，经 APNs（返回 201），设备通知栏正常弹出，
中文无乱码。

用途：任何需要「给手机发推送」的网页/PWA 项目，可以从这里起步，不必再踩一遍坑。

---

## 这套代码能做什么

| 能力 | 状态 |
|---|---|
| PWA 安装到 iOS 主屏 | ✅ |
| iOS 通知授权 | ✅ |
| VAPID 密钥生成与保管 | ✅ |
| 浏览器订阅 + 服务端存储（D1） | ✅ |
| 服务端发推送，APNs 返回 201 | ✅ |
| 设备收到通知，中文正常 | ✅ |
| SW 静默更新 | ✅ |
| 订阅被 iOS 轮换后自动续订 | ✅ 代码已写，长期有效性待观察 |

**不含**：账号体系、业务数据、定时任务、前端业务界面。这是刻意的——
只保留「推送机制」本身。

---

## 目录

```
functions/api/
  _lib/http.ts             JSON 响应 / 校验 / 请求体解析
  _lib/env.ts              Env 类型 + D1 最小类型声明
  push/public-key.ts       GET  返回 VAPID 公钥
  push/subscribe.ts        POST 保存订阅（endpoint 幂等 upsert）
  push/test.ts             POST 让服务器发一条推送（验证用）
worker/push.ts             Web Push 加密与发送（零 Node 依赖）
src/push-client.ts         浏览器端订阅逻辑
src/main.tsx               SW 注册与更新
src/App.tsx                验证页
public/sw.js               Service Worker：推送接收 + 通知点击
public/_headers            /sw.js no-cache + charset
migrations/0001_push_only.sql   只有 push_subscriptions 一张表
scripts/gen-vapid.mjs      生成 VAPID 并对，直接写入 Pages secret
scripts/migrate.mjs        建库 + 写回 database_id + 应用迁移
scripts/deploy.mjs         部署到 Cloudflare Pages
```

---

## 快速上手

### 0. 前置

- Node ≥ 22（用到原生 TS 执行）
- 一个 Cloudflare 账号（免费版足够）
- **必须是 HTTPS**（`localhost` 除外）
- iOS 需要 ≥ 16.4

### 1. 安装与配置

```bash
npm install
cp .env.local.example .env.local
```

编辑 `.env.local`，填入两项：

| 变量 | 从哪拿 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | https://dash.cloudflare.com/profile/api-tokens → Create Token |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 控制台任意页面右侧（或域名 URL 里那串 32 位十六进制） |

Token 权限（三选三，缺一不可）：

```
Account / Cloudflare Pages / Edit
Account / D1 / Edit
Account / Account Settings / Read
```

### 2. 建库

```bash
npm run db:migrate
```

它做四件事：建 D1 → 从 `wrangler.toml.example` 生成 `wrangler.toml` →
把 `database_id` 填进去 → 应用迁移。

> `wrangler.toml` 已 gitignore（里面是你的 database_id），仓库里只有模板。

### 3. 生成 VAPID 密钥

```bash
npm run vapid
```

它做两件事：**确保 Pages 项目存在**（不存在则用 `--force` 创建）→
生成一对密钥并写入 Pages secret。

一次生成**一对**，公钥+私钥在同一进程里分两次写入，保证配对。
私钥经 stdin 传递，不落磁盘、不回显。

> ⚠️ 切忌分别生成公钥和私钥——两次运行会得到不配对的密钥，
> 表现是推送被推送服务以 401 拒绝，极难排查。

### 4. 部署

```bash
npm run deploy
```

### 5. 在手机上验证

1. Safari 打开 **`https://pwa-spike-push.pages.dev`**
   （注意：`npm run deploy` 输出的 `https://<hash>.pwa-spike-push.pages.dev`
   是这次部署的预览地址，也能用，但主地址更短）
2. **共享 → 添加到主屏幕**（iOS 的共享按钮是底部方框带向上箭头 ⌃，不是文字「分享」）
3. **从主屏图标打开**（关键：Safari 标签页里没有推送 API）
4. 页面 5 项检查应全绿（HTTPS / SW / 通知权限 / VAPID 公钥 / 推送订阅）
5. 点「① 订阅推送」
6. 点「② 发送测试推送」
7. 等几秒，通知栏应出现

### 6. 确认部署真的生效

页面底部会显示构建时间和 SW 版本：

```
构建时间：2026/11/27 12:45:10
SW 版本：v5-2026-11-27
Origin: https://pwa-spike-push.pages.dev
```

改过 `sw.js` 后必须**从主屏图标打开 → 切后台 → 切回前台**才会更新，
iOS PWA 不会自动更新。SW 版本号变了才说明新代码在跑。

---

## 最关键的几个坑

### iOS：Safari 标签页里根本没有推送 API

`Notification` / `PushManager` 只存在于「已添加到主屏幕、且从主屏图标启动」
的独立窗口。在 Safari 里访问时这些 API **不存在**——不是不支持，是没装。

所以 UI 必须区分「平台不支持」和「还没安装」，否则会误导用户。

### 不要分两次生成 VAPID 公钥和私钥

ECDSA P-256 的私钥 `d` 与公钥 `(x, y)` 是绑定的。分两次跑脚本会得到
两组不匹配的密钥，推送被 401 拒绝。必须一次生成一对。

### Cloudflare Pages 不能用 `wrangler deploy`

新版 wrangler 会把 Pages 项目「委派」给 Workers 部署，走 `workers/scripts` API。
本项目要走的是 Pages API，必须用 `wrangler pages deploy`，且建项目时加 `--force`
（只需一次）。

另外 `wrangler deploy` 会往 `dist/` 注入 `wrangler.json`，而 Pages 会把 `dist/`
全部当静态资源公开上传——配置就泄露了。`deploy.mjs` 已自动清理。

### SQLite 只认 `--` 注释，`#` 会报错

迁移文件里写 `# 注释` 会得到：

```
unrecognized token: "#" at offset 0: SQLITE_ERROR [code: 7500]
```

只有真正执行迁移才会暴露。用 `--`。

### `pages secret put` 要求项目已存在

项目不存在时报错信息完全看不出原因。`gen-vapid.mjs` 已自动创建。

### 建 Pages 项目必须加 `--force`

否则 wrangler 会委派给 Workers 部署并失败。另外新版
`pages project create` 还要求 `--production-branch=master`。

### Node 26 不能直接 spawn `.cmd`

Windows 上 `npx` / `npm` 是 `.cmd`，Node 26 出于安全修复会抛 `EINVAL`。
用 `shell: true` 绕过会触发 DEP0190（参数不转义）。
正确做法是直接跑 `node_modules/wrangler/bin/wrangler.js`。

### SW 必须 no-cache

没有 `Cache-Control: no-cache`，手机上可能长期运行旧版 SW，
推送逻辑改了也不生效，且从外观上完全看不出来。

### `showNotification` 失败会连坐订阅

iOS 会把失败的 push 记为失败，**连续失败会撤销整个订阅**。
所以 `sw.js` 里做了两级兜底：完整选项失败就退到最小选项。

### 订阅会被 iOS 静默轮换

`pushsubscriptionchange` 事件触发时如果不重新上报，数据库里留的是失效 endpoint，
之后推送全部 410，订阅无声死亡。

---

## 已知限制

- 订阅的长期有效性（数天～数周后是否仍可用）尚未验证
- `test.ts` 端点没有鉴权，靠「必须知道 subscriptionId（UUID）」保护。
  生产环境应改为需要登录，或直接删除
- 单用户设计，多用户需要自行加 `user_id` 字段与鉴权
- 通知的 `tag` 相同会互相替换。业务上如需多条并存，要换成唯一 tag

---

## 参考

- RFC 8291（消息加密）
- RFC 8292（VAPID）
- RFC 8188（aes128gcm 内容编码）
- Web Push API（W3C）
- Apple「Web Push for Web Apps on iOS and iPadOS」