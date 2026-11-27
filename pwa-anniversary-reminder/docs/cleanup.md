# 停用与清理清单

如果以后不再用这个纪念日提醒，按下面顺序清理。
**顺序有讲究**：先停定时任务，再删服务，否则会留下一个每 5 分钟失败一次的定时任务。

---

## 1. 停掉定时任务（先做这一步）

定时任务跑在 **cron-job.org**，不在 GitHub 上。

### 删除 cron-job.org 的任务

1. 登录 https://console.cron-job.org/
2. 找到「纪念日提醒调度」这条
3. 点右侧 **Delete**（或先 **Disable** 观察几天）

删除后就不会再有请求打到 `/api/cron`。

> 如果只是禁用而不删除，之后重新启用即可，不用重新配置 URL 和 Header。

### 历史上的 GitHub Actions（已移除）

这个项目最初用 GitHub Actions 定时，但 `schedule` 在该仓库从未触发过
（实测 70+ 分钟零运行，只有手动 `workflow_dispatch` 生效），因此改为
cron-job.org。`.github/workflows/` 已从仓库删除，GitHub secrets 也已清除。

如果发现仓库里还有 `ANNIV_CRON_URL` / `ANNIV_CRON_TOKEN` 两个 secret
（Settings → Secrets and variables → Actions），删掉即可，不影响任何功能。

---

## 2. 清掉 Cloudflare 上的数据和配置

去 https://dash.cloudflare.com/ ，登录后选中本项目所在的账号
（Account ID 见 `.env.local` 的 `CLOUDFLARE_ACCOUNT_ID`）

### 2.1 删除 Pages 项目

**Workers & Pages → anniversary → Settings（最下方 Danger zone）→ Delete project**

删掉后 `https://anniversary-7uy.pages.dev` 立即失效，iPhone 上已安装的
PWA 会变成打不开的空壳，可以从主屏删掉。

### 2.2 删除 D1 数据库

**Storage & Databases → D1 SQL Database → anniversary-db → Delete**

⚠️ 这一步会删掉所有纪念日与推送订阅记录，不可恢复。
删除 Pages 项目**不会**连带删除 D1，必须单独删。

### 2.3 删除 API Token

**右上头像 → My Profile → API Tokens → 找到本项目用的那个 → Delete**

如果 `.env.local` 里的 token 还要给别的项目用，就别删，但要确认它没有
超出需要的权限。

---

## 3. 手机上清掉残留

1. 从主屏长按「纪念日」图标 → 删除 App
2. **设置 → 通知 → 纪念日 → 关闭/删除**
3. Safari → 设置 → 高级 → 网站数据 → 搜索 `pages.dev` → 删除

做完这三步，订阅就彻底失效了。否则 iOS 可能保留一个指向已删除端点的订阅。

---

## 4. 本地文件

可以整个删掉：

```
D:\code\s-demo\pwa-anniversary-reminder
D:\code\s-demo\pwa-spike
```

如果还想留作参考，至少删掉这两类：

```
pwa-anniversary-reminder/.env.local     含 Cloudflare token
pwa-anniversary-reminder/wrangler.toml  含 database_id
```

---

## 检查清单

- [ ] cron-job.org 的任务已删（或已禁用）
- [ ] Cloudflare Pages 项目已删（访问域名应 404）
- [ ] Cloudflare D1 数据库已删
- [ ] Cloudflare API Token 已删或已确认归属
- [ ] iPhone 主屏图标已删
- [ ] iPhone 通知权限已清
- [ ] 本地 `.env.local` 已删

---

## 保留的是什么

即使全部删掉，以下内容仍会留在 GitHub 上（如果推送过）：

- `pwa-spike/` —— Web Push 可行性验证代码，不含任何密钥
- 提交历史

这些都不含敏感信息，可以长期保留作为参考。要彻底清掉需要重写 git 历史，
代价大于收益，一般不必。