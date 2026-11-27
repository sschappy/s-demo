#!/usr/bin/env node
/**
 * 生成 VAPID 密钥对，并可选地直接写入 Cloudflare Pages secret。
 *
 * 用法：
 *   npm run vapid                 # 生成一对并直接写入 Pages secrets（推荐）
 *   node scripts/gen-vapid.mjs              # 只生成，公钥打屏幕、私钥省略
 *   node scripts/gen-vapid.mjs --show-private   # 连私钥一起打印
 *
 * 为什么不能分两次单独生成公钥/私钥：
 *   ECDSA P-256 的私钥 d 与公钥 (x, y) 是绑定的。分两次跑会得到两组
 *   互不匹配的密钥，表现是「推送发出去了但被推送服务 401 拒绝」——
 *   最难查的一类故障。所以一次生成一对，在同一进程里分两次写入。
 *
 * 安全：
 *   --apply 模式下私钥经 stdin 交给 wrangler，不写本地文件、不回显。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { generateVapidKeys } from '../worker/push.ts'

const PROJECT_NAME = process.env.CF_PAGES_PROJECT || 'pwa-spike-push'
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com'
const WRANGLER_JS = 'node_modules/wrangler/bin/wrangler.js'

const args = new Set(process.argv.slice(2))

/** 读取 .env.local（wrangler 需要 CLOUDFLARE_API_TOKEN / ACCOUNT_ID） */
function loadEnvLocal() {
  if (!existsSync('.env.local')) return
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

/**
 * 调 wrangler。
 *
 * 不用 npx / npm：Windows 上它们是 .cmd，Node 26 禁止直接 spawn（EINVAL）；
 * 用 shell:true 绕过会触发 DEP0190（参数不转义）。直接跑 JS 入口最稳。
 */
function wrangler(wrArgs, opts = {}) {
  return execFileSync(process.execPath, [WRANGLER_JS, ...wrArgs], {
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env: process.env,
    ...opts,
  })
}

/**
 * 确保 Pages 项目存在。
 *
 * 不加这一步，`pages secret put` 会在项目不存在时失败，而报错信息里
 * 完全看不出「你得先建项目」——新用户必然卡住。
 *
 * --force 是必须的：新版 wrangler 会把 Pages 项目「委派」给 Workers 部署，
 * 走 workers/scripts API 并失败。加 --force 才走旧的 Pages API。
 * 这个坑只在建项目时处理一次。
 */
function ensurePagesProject() {
  let exists = false
  try {
    const out = wrangler(['pages', 'project', 'list'], { capture: true })
    exists = out.includes(PROJECT_NAME)
  } catch (e) {
    // 连列表都拿不到，说明凭据有问题，直接暴露出来
    console.error('✗ 无法访问 Cloudflare Pages（检查 token 的 Pages/Edit 权限）')
    console.error(String(e.stdout || '') + String(e.stderr || ''))
    process.exit(1)
  }

  if (exists) {
    console.log(`  ✓ Pages 项目 ${PROJECT_NAME} 已存在`)
    return
  }

  console.log(`▶ 创建 Pages 项目 ${PROJECT_NAME}`)
  try {
    wrangler(['pages', 'project', 'create', PROJECT_NAME, '--production-branch=master', '--force'])
  } catch (e) {
    console.error('✗ 创建 Pages 项目失败')
    console.error(String(e.stdout || '') + String(e.stderr || ''))
    process.exit(1)
  }
  console.log(`  ✓ 已创建`)
}

/** 把值通过 stdin 交给 wrangler pages secret put，避免出现在命令行历史里 */
function putSecret(key, value) {
  wrangler(['pages', 'secret', 'put', key, `--project-name=${PROJECT_NAME}`], {
    stdio: ['pipe', 'inherit', 'inherit'],
    input: value + '\n',
  })
}

loadEnvLocal()

if (args.has('--apply')) {
  ensurePagesProject()

  const { publicKey, privateKey } = await generateVapidKeys()

  for (const [key, value] of [
    ['VAPID_PUBLIC_KEY', publicKey],
    ['VAPID_PRIVATE_KEY', privateKey],
    ['VAPID_SUBJECT', SUBJECT],
  ]) {
    process.stdout.write(`\n▶ 写入 ${key}\n`)
    putSecret(key, value)
  }

  process.stdout.write(`
════════════════════════════════════════════════════════════

  VAPID 公钥（可公开，已写入 secret）：

  ${publicKey}

  私钥已写入 secret，不在此显示。

  下一步：npm run deploy

════════════════════════════════════════════════════════════
`)
} else {
  const { publicKey, privateKey } = await generateVapidKeys()
  const showPrivate = args.has('--show-private')
  process.stdout.write(`
VAPID_PUBLIC_KEY=${publicKey}
${showPrivate ? `VAPID_PRIVATE_KEY=${privateKey}\n` : 'VAPID_PRIVATE_KEY=<已省略，加 --show-private 才显示>\n'}
`)
  if (!showPrivate) {
    process.stdout.write(`
推荐直接用：npm run vapid
（自动建 Pages 项目、把密钥经 stdin 写入 secret，不落磁盘）
`)
  }
}