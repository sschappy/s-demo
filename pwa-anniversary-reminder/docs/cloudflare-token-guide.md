# Cloudflare API Token 申请指引

> 目标：拿到两个值，写进项目根目录的 `.env.local`。
> 全程在**手机**上操作（你手机能登录 Cloudflare，电脑浏览器会被 Turnstile 卡住）。

---

## 一、先理解要拿什么

| 名称 | 长相 | 用途 | 敏感度 |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | 40 位随机字符串 | 让 `wrangler` 用命令行部署、建数据库 | ★★★ 等同于密码 |
| `CLOUDFLARE_ACCOUNT_ID` | 32 位十六进制 | 告诉 `wrangler` 往哪个账号下部署 | ★ 半公开 |

> ⚠️ **这两个值不要发到聊天里，也不要提交到 git。**
> 项目根目录的 `.gitignore` 已经排除了 `.env.local`，按下面步骤写进文件我就能读。

---

## 二、第一步：创建 API Token

### 1. 打开页面

手机浏览器访问：

```
https://dash.cloudflare.com/profile/api-tokens
```

如果跳到了别处，就按这个路径点：
**右上角头像 → My Profile（我的个人资料） → API Tokens（API 令牌）**

### 2. 选择「自定义令牌」

页面上会有几种创建方式，**不要**用模板。点：

**Create Token（创建令牌）** → 找到 **Custom token（自定义令牌）** → **Get started（开始使用）**

> 用模板（如 "Edit Cloudflare Workers"）拿不到 D1 权限，且我们走 Pages 路线不缺 Workers 权限，所以用自定义最干净。

### 3. 填写名称

**Token name（令牌名称）** 随便填，建议：

```
anniversary-pwa-deploy
```

### 4. 配置权限（关键，共 3 条）

在 **Permissions（权限）** 区域，逐条添加。每条都是三个下拉框：

| # | 第一个框 | 第二个框 | 第三个框 |
|---|---|---|---|
| 1 | **Account**（账户） | **Cloudflare Pages** | **Edit**（编辑） |
| 2 | **Account** | **D1** | **Edit** |
| 3 | **Account** | **Account Settings** | **Read**（读取） |

填完应该长这样：

```
Permissions
  Account   Cloudflare Pages    Edit      ✕
  Account   D1                  Edit      ✕
  Account   Account Settings    Read      ✕
```

**为什么需要这三条：**

- `Cloudflare Pages: Edit` —— 创建 Page 项目、上传前端文件
- `D1: Edit` —— 创建数据库、执行建表语句、读写提醒数据
- `Account Settings: Read` —— `wrangler` 启动时要读账号信息，缺了会报权限错误

### 5. 配置资源范围

**Account Resources（账户资源）**：

- 选 **Include（包含）**
- 右边下拉选择**你的账号名**（通常只有一条，直接选）

如果看到 **Zone Resources**，留空或忽略——我们不需要操作 DNS。

### 6. 设置有效期（可选但建议）

**TTL（有效期）**：建议选 **1 year** 或保持默认。
不要选「不失效」，万一 token 泄露了不好收场。

### 7. 创建并复制

点 **Continue to summary（继续到摘要）** → 核对上面 3 条权限无误 → **Create Token（创建令牌）**

页面会显示令牌明文，**只显示这一次**。长按复制。

> 如果没复制就走了，只能删掉重建，无法再查看。

---

## 三、第二步：找到 Account ID

任选一种：

**方法 A（最快）**
手机访问 `https://dash.cloudflare.com`，进入任一域名或 Workers & Pages 页面，
网址里有一段 32 位十六进制，形如：

```
dash.cloudflare.com/1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/home
                 └────────── 这就是 Account ID ──────────┘
```

**方法 B（最准）**
访问 `https://dash.cloudflare.com/?to=/:account/workers-and-pages`，
页面**右侧**有 **Account Details** 区块，点旁边的复制按钮。

**方法 C（命令行）**
如果 token 已经拿到，可以在电脑上跑：

```bash
cd D:/code/s-demo/pwa-anniversary-reminder
npx wrangler whoami
```

会直接打印 Account ID（需要已配置 token）。

---

## 四、第三步：写进文件

在电脑上创建文件：

```
D:\code\s-demo\pwa-anniversary-reminder\.env.local
```

内容（把两处占位符换成真实值，等号两边不要有空格）：

```dotenv
CLOUDFLARE_API_TOKEN=这里粘贴你的40位token
CLOUDFLARE_ACCOUNT_ID=这里粘贴32位account-id
```

保存后告诉我一声，我执行下面的命令验证，**不需要你把值发给我**：

```bash
cd D:/code/s-demo/pwa-anniversary-reminder
npx wrangler whoami
```

看到账号名 + 权限列表就说明配置成功。

---

## 五、常见问题

### Q: 手机上找不到 "Custom token"

Cloudflare 一直在改版。如果只有模板可选，就选 **Edit Cloudflare Workers** 模板，
然后点 **+ Add more** 手动加 `D1 → Edit` 和 `Account Settings → Read`。
效果一样。

### Q: 创建后 `wrangler whoami` 报 403 或 "Authentication error"

按顺序排查：

1. 检查 `.env.local` 里有没有多余空格、引号、换行
2. 确认 3 条权限都加了
3. 确认 Account Resources 里选中了你的账号（不是 "All accounts" 之外的空值）
4. token 创建后需要几秒钟生效，等 30 秒再试

### Q: 报 "Unable to authenticate request" 但 token 确认没错

大概率是本机 FastGithub 在拦截。这个项目的命令行操作用 `wrangler`，
它走 `api.cloudflare.com`（实测可达），但如果失败，临时关掉 FastGithub 再试。

### Q: `wrangler pages deploy` 报 "project not found"

Pages 项目还不存在。第一次部署要么用 `--project-name` 让它自动创建，
要么先在网页端手动建一个空项目。这个我后面部署时会处理。

### Q: token 泄露了怎么办

立刻回到 `https://dash.cloudflare.com/profile/api-tokens`，
找到该 token，点 **Roll（轮换）** 生成新值，或 **Delete（删除）** 后重建。
然后更新 `.env.local`。

---

## 六、配置成功后的样子

`.env.local` 文件里应该是这样（示例，值都是假的）：

```dotenv
CLOUDFLARE_API_TOKEN=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_ab
CLOUDFLARE_ACCOUNT_ID=1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d
```

然后我就能：

1. 建 D1 数据库并执行建表
2. 生成 VAPID 推送密钥
3. 构建前端并部署到 Pages
4. 拿到 `https://<项目名>.pages.dev` 地址，你在手机上验证