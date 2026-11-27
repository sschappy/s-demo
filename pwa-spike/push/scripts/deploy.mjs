#!/usr/bin/env node
/**
 * 部署到 Cloudflare Pages（Direct Upload 路线）。
 *
 * 为什么不用 `wrangler deploy`：
 *   新版 wrangler 会把 Pages 项目「委派」给 Cloudflare Workers 部署，
 *   走 workers/scripts API。而本项目的网络环境无法访问 workers.dev，
 *   且 Worker 路线会生成 wrangler.json 混进产物一起上传。
 *   这里显式用 `wrangler pages deploy`，直接走 Pages API。
 *
 * 依赖 .env.local：
 *   CLOUDFLARE_API_TOKEN
 *   CLOUDFLARE_ACCOUNT_ID
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'

const PROJECT_NAME = process.env.CF_PAGES_PROJECT || 'pwa-spike-push'
const PRODUCTION_BRANCH = 'master'

function loadEnvLocal() {
  if (!existsSync('.env.local')) {
    console.error('✗ 找不到 .env.local，参考 .env.local.example 与 docs/setup.md')
    process.exit(1)
  }
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

// 不用 npx / npm：
//   - Windows 上它们是 .cmd，Node 26 禁止直接 spawn .cmd（EINVAL）
//   - 用 shell:true 绕过会触发 DEP0190（参数不转义）
// 直接跑 wrangler 的 JS 入口和 vite 的 JS 入口，跨平台且无告警。
const WRANGLER_JS = 'node_modules/wrangler/bin/wrangler.js'
const VITE_JS = 'node_modules/vite/bin/vite.js'

function wrangler(args, opts = {}) {
  return execFileSync(process.execPath, [WRANGLER_JS, ...args], {
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    ...opts,
  })
}

const step = (m) => console.log(`\n▶ ${m}`)
const ok = (m) => console.log(`  ✓ ${m}`)

loadEnvLocal()

for (const key of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
  if (!process.env[key]) {
    console.error(`✗ .env.local 缺少 ${key}`)
    process.exit(1)
  }
}

step('检查 wrangler.toml')
// wrangler.toml 已 gitignore（含你的 database_id），新克隆的仓库里没有它。
// 缺了它 Pages Functions 会拿不到 D1 绑定，部署后端点报 500 且毫无线索。
if (!existsSync('wrangler.toml')) {
  console.error('  ✗ 找不到 wrangler.toml')
  console.error('    先运行：npm run db:migrate')
  console.error('    （它会建库并从 wrangler.toml.example 生成本文件）')
  process.exit(1)
}
ok('存在')

step('检查凭据')
try {
  const out = wrangler(['whoami'], { capture: true })
  const m = /Account ID\s*│\s*([0-9a-f]{32})/i.exec(out)
  ok(`已登录${m ? `，账号 ${m[1]}` : ''}`)
} catch (e) {
  console.error('  ✗ 凭据无效')
  console.error(String(e.stdout || '') + String(e.stderr || ''))
  process.exit(1)
}

step('构建前端')
execFileSync(process.execPath, [VITE_JS, 'build'], { stdio: 'inherit' })
ok('产物在 dist/')

// 清理可能混进产物的配置（新版 wrangler 会自动生成）
step('清理产物中的配置文件')
for (const f of ['dist/wrangler.json', 'dist/wrangler.jsonc', 'dist/.assetsignore']) {
  if (existsSync(f)) {
    unlinkSync(f)
    ok(`删除 ${f}`)
  }
}

step(`确保 Pages 项目存在: ${PROJECT_NAME}`)
try {
  wrangler(['pages', 'project', 'list'], { capture: true })
  ok('项目列表已获取')
} catch (e) {
  console.error('  ✗ 无法访问 Pages（检查 token 的 Cloudflare Pages/Edit 权限）')
  console.error(String(e.stdout || '') + String(e.stderr || ''))
  process.exit(1)
}

step('部署到 Pages')
wrangler([
  'pages',
  'deploy',
  'dist',
  `--project-name=${PROJECT_NAME}`,
  `--branch=${PRODUCTION_BRANCH}`,
  '--commit-dirty=true',
])

console.log(`
════════════════════════════════════════════════════════════

  部署完成

  Pages 会自动分配一个带随机后缀的地址，形如
    https://<hash>.<项目名>.pages.dev

  查确切地址：控制台 → Pages → ${PROJECT_NAME} → 部署记录

════════════════════════════════════════════════════════════
`)