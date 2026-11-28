# 项目状态（2026-11-27）

## 一句话

纪念日提醒 PWA 已跑通并改造成**多用户**（≤5 人共享）：口令登录 → 数据按用户隔离 →
农历换算 → 远程推送到各自 iPhone → 定时自动调度。

线上：https://anniversary-7uy.pages.dev

多用户的设计取舍与安全模型见 **`docs/multi-user.md`**。

---

## 架构

```
cron-job.org（每 5 分钟，外部服务）
    ↓ POST + Authorization: Bearer <CRON_TOKEN>
Cloudflare Pages Functions  /api/cron
    ↓ 补货（物化未来 45 天通知）→ 派发（查到期未发）
D1 数据库  notifications 表
    ↓ sendPush（VAPID 签名 + RFC 8291 加密）
APNs → iPhone 通知栏
```

**GitHub 不参与运行**，仓库只作代码备份。

---

## 已验证通过

| 能力 | 证据 |
|---|---|
| 登录（口令 + HMAC Cookie） | 错误口令提示剩余次数，正确口令发 Cookie |
| 多用户隔离 | 两台手机各自登录，互相看不到对方的纪念日 |
| 提醒 CRUD | 增删改查实测通过 |
| 农历换算 | 2027 春节 = 2027-02-06 正月初一 |
| 农历重复 | 腊月廿八、十月十七、八月十五 反查全对 |
| 远程推送 | iPhone 收到「定时器验证」「cron-job验证」 |
| cron 自动调度 | cron-job.org 16:05 起每 5 分钟，200 OK |
| 补货回看窗口 | 15:44 的提醒在 16:05 才被补推——1 小时窗口救了漏推 |

### 关于「库里同时有公历和农历两类提醒」

库里的提醒可能同时存在 `calendar_type` 为 `'lunar'` 和 `'solar'` 的记录。
排查时如果一律按公历算下次发生，结论会完全不对：

- 农历提醒的 `year/month/day` 是**农历日期**，下次发生要经过农历换算，
  可能与公历日期相差一个多月
- 换算后的下次发生若超过 45 天补货窗口，`notifications` 里就不会有记录

**所以看到 `notifications` 表只有一两条（或为空）通常不是 bug。**
排查顺序：先查 `calendar_type`，再算下次发生，最后看是否落在补货窗口内。

**只有 45 天内到期的才会被物化成通知。**

---

## 今天修的 4 个真实 bug

### 1. 倒计时显示「明天」但实际是几分钟后

- **根因**：`Math.ceil((atMs - nowMs) / 86400000)`，任何非零正值都变成 1
- **修复**：拆成两个字段，`daysLeft` 按日历日算（用提醒自己的时区），`inMinutes` 精确分钟
- **文件**：`functions/api/_lib/reminder-view.ts`、`src/format.ts`
- **测试**：`test/countdown.test.ts`（18 个）

### 2. 所有 cron 推送静默失败（BadWebPushTopic）

- **根因**：`tag: anniv-<uuid>` 共 42 字符，直接当 Web Push `Topic` 头传给 APNs，
  超出 RFC 8030 的 32 字符上限 → 400 `{"reason":"BadWebPushTopic"}`
- **为什么 test-push 能成功**：它用的 tag 是 `anniv-spike`（11 字符）
- **修复**：`toPushTopic()` 用 FNV-1a 散列成 6 字符
- **文件**：`worker/push.ts`
- **测试**：`test/push-topic.test.ts`（10 个）

### 3. 失败通知无限重试

- **根因**：`attempts` 只累加无上限，失败的通知每 5 分钟重推一次
- **修复**：`claimDueNotifications` 加 `AND attempts < 5`
- **文件**：`functions/api/_lib/scheduler-db.ts`

### 4. wrangler.toml 未被 gitignore

- **根因**：里面含真实 database_id
- **修复**：加 gitignore 规则 + 创建 `wrangler.toml.example` 模板 + `setup.mjs` 自动从模板生成

---

## 走过的一个弯路（记录以免重犯）

GitHub Actions 的 `schedule` 在这个仓库**从未触发过**：

- workflow 注册状态 `active`
- 手动 `workflow_dispatch` 两次都成功（绿色）
- 但 70+ 分钟内 `schedule` 零运行，`cron_runs` 表零记录

已改用 cron-job.org，`.github/workflows/` 已从仓库删除。

---

## 一次严重的误判（教训）

排查推送失败期间，我两次抛出错误结论：

1. 「`reminders/index.ts` 和 `[id].ts` 循环引用导致打包卡死」
2. 「Cloudflare 边缘传播延迟」

**真实原因**：本机网络问题。FastGithub（PID 40600）在做 MITM，导致 Node 的 `fetch` 证书验证失败。

判断依据：`curl` 连静态文件 `sw.js` 都能 30 秒超时，`github.com` 也超时。

**以后遇到「部署后接口卡住」，第一步应该是 `curl` 一个纯静态文件做对照，而不是猜代码。**

---

## 待办

### 需要你操作

1. **部署多用户版本**（改动较大，见下面「升级步骤」）
2. **给三条生日加提前量** —— 现在都是 `[0]`（只当天提醒），建议加「提前 3 天」「提前 1 周」
3. **轮换 Cloudflare API Token** —— `.env.local` 里的那个曾在聊天记录中出现过

### 升级步骤（单用户 → 多用户）

```bash
npm run db:migrate:remote              # 建 users 表、加 owner_id 列
npm run add-user -- --label me         # 创建你自己，会打印新口令
npm run deploy
```

⚠️ **升级后所有已登录设备会掉线一次**，需要用新口令重新登录。
这是刻意的：旧 Cookie 里没有用户身份，不能继续用。
手机上的推送订阅不受影响（subscriptions 表被认领给第一个用户）。

### 我可以做

4. 清理两条已过期的测试提醒（`测试`、`定时器验证`），需网络恢复

---

## 关键配置位置

具体值都不写在这里，按下面的位置自己取：

| 项 | 在哪里 |
|---|---|
| 登录口令 | 每个用户一份，`npm run add-user` 时打印一次；丢了用 `--reset-pass` |
| cron token | cron-job.org 任务的 Authorization 头；Cloudflare secret `CRON_TOKEN` |
| VAPID 公私钥 | Cloudflare Pages secrets |
| D1 库 | 名为 `anniversary-db`，ID 见 `wrangler.toml`（已 gitignore） |
| 定时任务 | cron-job.org「纪念日提醒调度」 |
| Cloudflare token | `.env.local`（已 gitignore） |

## 常用命令

```bash
npm run deploy              # 部署（先退出 FastGithub，否则 fetch failed）
npm run setup               # 生成/更新 secrets
npm run add-user -- --label wife   # 加用户，打印口令一次
npm run users               # 列出用户
npm test                    # 229 个测试
npm run db:migrate:remote   # 应用 D1 迁移
```

⚠️ 跑 `npm run deploy` / `wrangler` 前必须退出 FastGithub，否则证书验证失败。
