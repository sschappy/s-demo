# 在另一台机器上管理用户

场景：换电脑、或在一台新机器上帮朋友重设口令。
不需要重新部署，也不需要改动线上任何配置。

---

## 前提

管理用户就是在**你的电脑上对 Cloudflare D1 执行几条 SQL**。
所以新机器需要两样东西：

1. 能跑 Node（`node -v` 有输出即可，仓库要求 Node 18+）
2. 有 Cloudflare API Token 和 Account ID

**这两样都不会跟着 git 走**——它们的文件被 `.gitignore` 排除，
因为它们能直接操作你的线上资源。

---

## 完整步骤

### 1. 克隆仓库并装依赖

```bash
git clone https://github.com/sschappy/s-demo.git
cd s-demo/pwa-anniversary-reminder
npm install
```

### 2. 重建 `.env.local`

```bash
cp .env.local.example .env.local
```

然后填入两个值：

```bash
CLOUDFLARE_API_TOKEN=<你的 API Token>
CLOUDFLARE_ACCOUNT_ID=<你的 Account ID>
CF_PAGES_PROJECT=anniversary
```

**这两个值在哪找**：

| 值 | 位置 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 旧机器的 `.env.local` 里有；丢了只能重新创建：<br>https://dash.cloudflare.com/profile/api-tokens → Create Token → Start from scratch<br>权限：**Cloudflare Pages / Edit**、**D1 / Edit**、**Account Settings / Read** |
| `CLOUDFLARE_ACCOUNT_ID` | 登录 https://dash.cloudflare.com → 右侧 **Account Details** → 末行 32 位十六进制 |

> ⚠️ **API Token 不要走聊天软件传**。它是可直接操作你线上资源的凭据。
> 如果必须传，用完立刻在 Cloudflare 后台 Delete 重建。

### 3. 重建 `wrangler.toml`

```bash
cp wrangler.toml.example wrangler.toml
```

把里面的 `REPLACE_WITH_YOUR_D1_ID` 换成真实的 database_id：

```bash
npx wrangler d1 list
```

输出里找到 `anniversary-db`，它的 UUID 就是 database_id。粘进去：

```toml
[[d1_databases]]
binding = "DB"
database_name = "anniversary-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

### 4. 确认能连上

```bash
npm run users
```

预期看到你现有的用户列表。**这一步成功就说明配置正确了**，
后面所有用户管理命令都能用。

---

## 常用的管理命令

```bash
npm run users                                    # 列出所有用户
npm run add-user -- --label wife                 # 新增，会打印口令一次
npm run add-user -- --label wife --reset-pass    # 重设口令，打印新口令
npm run add-user -- --label wife --disable       # 停用（保留数据）
npm run add-user -- --label wife --enable        # 重新启用
```

默认作用在**远程 D1**（线上）。加 `--local` 只改本地开发副本。

---

## 口令怎么交给对方

口令只显示一次，D1 里存的是 PBKDF2 哈希，不可逆。传递时注意：

| 方式 | 评价 |
|---|---|
| 当面说 / 写在纸上 | ✅ 最安全 |
| 对方在旁边看着你跑命令 | ✅ |
| 电话 / 语音 | ⚠️ 可以，事后让对方改掉 |
| 微信 / 短信 / 邮件 | ⚠️ 会留在记录里。可接受但别长期有效 |
| 公开的地方 | ❌ |

**建议的做法**：重置后先给对方一个临时口令，让对方登录后在设置页自己改。
（自己改口令的功能还没做——目前只能你这边 `--reset-pass`。）

---

## 如果新机器只是临时用

管理完就删掉凭据，避免遗留在共享电脑上：

```bash
rm .env.local wrangler.toml
```

`node_modules` 可以留着，它不含凭据。

---

## 排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `✗ .env.local 缺少 CLOUDFLARE_API_TOKEN` | 第 2 步没做或没填 | 检查文件内容 |
| `fetch failed` / 证书错误 | 本机开了 FastGithub 之类的代理做 MITM | 退出代理后重试 |
| `no such table: users` | 线上没跑过迁移 | `npm run db:migrate:remote` |
| `Authentication error [code: 10000]` | Token 权限不足 | 确认有 D1 / Edit 权限 |
| `D1 database not found` | 第 3 步 database_id 填错 | `npx wrangler d1 list` 重新取 |
| `✗ 用户 x 已存在` | 同 label 重复添加 | 改口令用 `--reset-pass`，改名先 `--disable` 再新增 |

---

## 为什么不做一个网页管理界面

考虑过，没做。理由：

- **低频**。加人、改口令是一年几次的操作，不值得为它写界面
- **高权限**。管理界面若存在，会话被盗 = 攻击者能给自己加账号
- **凭据不外流**。脚本在你本机跑，API Token 不需要上传到任何地方

5 人规模下，「新机器 5 分钟重建配置」的成本低于「多维护一个攻击面」的成本。
如果将来用户数上到几十人，这个判断应该重新评估。