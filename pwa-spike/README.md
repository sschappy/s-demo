# PWA 可行性验证集合（spike）

这里存放**已验证过、可以直接复用**的技术方案。每个子目录是一个独立验证，
有各自的依赖、配置和部署目标，**互不影响**。

目的不是做产品，而是把「这个技术在目标设备上到底行不行」测清楚，
并把结论和踩过的坑写下来，让下一个项目不必重来一遍。

## 目录

| 验证 | 内容 | 结论 | 关键约束 |
|---|---|---|---|
| [`push/`](push/) | Web Push：服务器 → APNs → iPhone 通知栏 | ✅ 2026-11-27 实测通过 | iOS 必须从主屏图标启动 |

## 为什么每个验证一个子目录

- **独立部署**：每个验证有自己的 Cloudflare Pages 项目和 D1，改坏一个不影响其他
- **独立依赖**：某个验证过时需要 Node 22，另一个需要 Node 26，互不牵制
- **可整目录删除**：验证结论失效（比如浏览器改了行为）时，直接删掉重测
- **可整目录复用**：新项目要某个能力，复制那一个目录就是起点

## 新增一个验证

```
pwa-spike/
├── README.md           ← 本文件，记得加一行
└── <名字>/
    ├── README.md       验证目标、步骤、结论、踩的坑
    ├── package.json    独立的依赖
    ├── wrangler.toml   独立的 Pages 项目与 D1（如需要）
    └── ...
```

三条要求：

1. **README 必须写结论**——「测过了」没用，要写清在什么设备、什么版本上、结果如何
2. **必须写清前置条件**——比如推送验证必须从主屏图标启动，不写的话别人会卡住
3. **不含密钥**——`.env.local`、私钥、API Token 一律 `.gitignore`，只留 `.example`

## 通用经验（跨验证适用）

### Windows + Git Bash 下给 curl 传中文会变 GBK

命令行里写 `-d '{"title":"中文"}'`，curl 会按系统代码页 CP936 转字节再发出，
服务端收到的就不是 UTF-8。用 stdin 管道绕开：

```bash
printf '%s' '{"title":"中文"}' | curl -sS -X POST -H 'content-type: application/json' --data-binary @- URL
```

### Node 26 不能直接 spawn `.cmd`

Windows 上 `npx` / `npm` 是 `.cmd` 包装，Node 26 会抛 `EINVAL`。
用 `shell: true` 绕过会触发 DEP0190（参数不转义）。
正确做法是直接跑 JS 入口：

```js
execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args])
```

### Cloudflare Pages 不能用 `wrangler deploy`

新版 wrangler 会把 Pages 项目委派给 Workers 部署。必须用
`wrangler pages deploy <dir>`，建项目时加 `--force`（只需一次）。
且 `wrangler deploy` 会往产物里注入 `wrangler.json`，被 Pages 一起公开上传。

### 部署后确认真的生效

Pages 会分配带随机后缀的地址，**部署输出的 URL 不是最终访问地址**。
以 `https://<项目名>.pages.dev` 为准，并在页面上显示构建时间与 SW 版本，
否则无法判断手机上跑的是新代码还是旧代码。