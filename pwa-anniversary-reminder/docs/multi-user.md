# 多用户设计说明

5 人以内的小范围共享（家人、朋友）的实现方式与关键取舍。

---

## 一句话

**一套部署，一套 VAPID，每个用户一个口令。** 数据在同一张表里，
靠 `owner_id` 隔离；推送按 `owner_id` 分流到各自的设备。

---

## 数据模型

```
users
  id          用 UUID。不走自增，避免被枚举
  label       你自己认人的短标识（wife / friend-a），唯一
  pass_hash   PBKDF2-HMAC-SHA256，格式 pbkdf2$迭代$盐$哈希
  disabled    停用后无法登录，数据保留

reminders
  + owner_id  归属人，可 NULL（仅用于旧数据认领的过渡期）

push_subscriptions
  + owner_id  归属人。派发时按它筛，这是防跨用户推送的关键
```

### 为什么不用「每人一个数据库」

D1 免费版对一个账号的数据库数量有限制，且 5 套迁移、5 套 schema、
5 次升级是纯粹的重复劳动。逻辑隔离在 5 人规模下足够，代价是
`owner_id` 条件必须每处都写对——这一点的保障方式见下文「三重防线」。

---

## 三重防线

### 1. 会话里带 uid

```
Cookie payload = { uid, exp }
```

没有 uid 的旧 Cookie 一律拒绝（`verifySessionCookie` 显式检查）。
这不是兼容性疏忽，是故意的：升级后所有人的会话失效一次，
重新登录即可，换来的是「服务端永远知道这是谁」。

### 2. 每条 SQL 都带 owner_id

`functions/api/_lib/reminders-repo.ts` 里除诊断用的 `countReminders` 外，
每个函数第一个参数都是 `ownerId`。

越权返回 **404 而非 403**：403 等于告诉对方「这条数据确实存在」，
可以据此枚举。404 对「不存在」和「不是你的」不作区分。

### 3. 派发按 owner 分流

`worker/cron.ts` 的 `dispatchDueWithMeta`：

```
claimDueNotifications  → 每条通知带 ownerId（JOIN reminders）
listSubscriptions(ownerId) → 只取该用户的设备
```

**这是本项改造修复的最严重问题。** 原先的实现是
「取全部订阅，对每条通知遍历全部订阅」，单用户时看不出问题，
多用户时 A 的纪念日会弹到 B 的手机上。

---

## 测试如何保证不退化

### 真实 SQLite，不是 mock

`test/isolation.test.ts` 用 `node:sqlite` 跑**真正的迁移脚本**，
再调用**真正的 repo 函数**。用 mock 实现 repo 接口，等于
自己写一遍 SQL 再自己验证，测不出「UPDATE 少了 owner_id 条件」。

### 做过变异验证

写完测试后故意破坏代码，确认测试会红：

| 破坏点 | 结果 |
|---|---|
| `listReminders` 去掉 owner 过滤 | ✅ 测试红 |
| `getReminder` 去掉 owner 过滤 | ✅ 测试红 |
| `deleteReminder` 去掉 owner 过滤 | ✅ 测试红 |
| `listSubscriptions` 去掉 owner 过滤 | ✅ 2 条测试红（含端到端） |

一个抓不到 bug 的测试是废的。以后改这个文件，先做同样的检查。

### 端到端覆盖

`真实 SQLite：调度层按 owner 分流 > 端到端：只有通知所有者的订阅收到推送`
会在真实 D1 实现上跑一次完整派发，断言推送列表里只有所有者的设备。

---

## 并发与容量

### 日志自动清理

`cron_runs` 每 5 分钟写一条（每天 288 条，每年约 10.5 万条）。
它只是排查用的运行日志，不参与业务逻辑。

`/api/cron` 每次运行顺手删掉 **30 天前**的记录：

```sql
DELETE FROM cron_runs WHERE started_at < <now - 30天>
```

所以表规模稳定在约 8,600 行（约 1MB）。删失败不影响推送主流程。
留 30 天足够定位「某天为什么没推送」。

### Workers 免费版 50 子请求上限

原先补货是「每条提醒一次查询」。
5 个用户各 10 条提醒 = 50 次查询，加派发阶段直接超限，
整个 cron 失败。

已改为 `existingKeysForAll(from, to)` 一次取回窗口内全部键，
在内存里用 Set 比对。单次 cron 子请求估算：

```
补货  2 次
派发  1 次（认领）+ 每个不同用户 1 次（取订阅）+ 每条通知 1~2 次（标记）
固定  2 次（cron_runs）
────────────────────────────────────
5 个用户各 2 条通知 ≈ 20 次
```

余量充足。如果以后用户数上万，需要改成按 owner 分批。

### 无订阅用户的通知会被消费掉

`skipped` 计数。为什么不留在待发送里：
`claimDueNotifications` 按 `fire_at` 升序取，滞留行会每 5 分钟
被重新捞出，占满 `batchSize` 名额，把其他用户的新通知饿死。

纪念日文案有时效性（「明天」「还有 3 天」），过了就没意义，
丢弃是正确的。用户之后开启推送时，补货会把未来的发生重新物化。

---

## PBKDF2 迭代次数

当前 **10000**。

| 迭代 | 单次耗时 |
|---|---|
| 10000 | 2.6 ms |
| 100000 | 30.5 ms |
| 210000 | 40.8 ms |

OWASP 对 PBKDF2-HMAC-SHA256 的建议下限是 600000，但
Workers 免费版单请求 CPU 只有 10ms。10000 是在这个约束下的折中，
配合「失败 5 次锁 15 分钟」，在线暴力破解不可行。

迭代次数存在哈希串里，调高只影响新口令，旧口令仍能校验——
不需要全量重算。

---

## 已知的取舍

| 取舍 | 原因 |
|---|---|
| 口令登录，不是邮箱验证 | 5 人规模，没有找回需求；少一个邮件服务依赖 |
| 登录限流在内存里 | 实例重启归零。对 5 人够用，严格限流需 D1/KV |
| 没有管理界面 | 加人是低频操作，网页后台等于多一个攻击面 |
| 共用一对 VAPID 密钥 | VAPID 标识「应用服务器」而非用户，共用是正确的 |
| 一台设备换人时订阅转给新用户 | endpoint 全局唯一，upsert 时覆盖 owner_id |

---

## 停用与删除

**停用**（`--disable`）：立即生效。每次 API 请求都会查用户状态，
旧 Cookie 下次请求即被拒。数据保留。

**删除**：目前没有 `--delete`。如需彻底清除：

```sql
DELETE FROM notifications WHERE reminder_id IN (SELECT id FROM reminders WHERE owner_id = '<uid>');
DELETE FROM reminders WHERE owner_id = '<uid>';
DELETE FROM push_subscriptions WHERE owner_id = '<uid>';
DELETE FROM users WHERE id = '<uid>';
```

顺序不能反：`notifications` 有 `ON DELETE CASCADE` 指向 `reminders`，
但显式删一遍更稳妥。