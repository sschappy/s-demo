#!/usr/bin/env node
/**
 * 一次性初始化：生成所有必需的 secret 并写入 Cloudflare Pages。
 *
 * 生成并写入：
 *   SESSION_SECRET     会话 Cookie 的 HMAC 密钥
 *   CRON_TOKEN         外部定时器调 /api/cron 用的 Bearer token
 *   VAPID_PUBLIC_KEY   Web Push 公钥
 *   VAPID_PRIVATE_KEY  Web Push 私钥
 *   VAPID_SUBJECT      VAPID 联系地址
 *
 * 注意：这里**不再生成 LOGIN_PASSPHRASE**。
 * 多用户版本的口令以 PBKDF2 哈希存在 D1 的 users 表里，
 * 用 `npm run add-user -- --label <名字>` 添加，口令会单独打印一次。
 * 旧部署残留的 LOGIN_PASSPHRASE secret 可以删掉，它已被忽略。
 *
 * 已存在的 secret 默认跳过，用 --rotate <名字> 强制覆盖。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { generateVapidKeys } from '../worker/push.ts'

const PROJECT_NAME = process.env.CF_PAGES_PROJECT || 'anniversary'
const WRANGLER_JS = 'node_modules/wrangler/bin/wrangler.js'
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com'

const args = process.argv.slice(2)
const rotateArg = args.indexOf('--rotate')
const forceRotate = rotateArg >= 0 ? args[rotateArg + 1] : null

function loadEnvLocal() {
  if (!existsSync('.env.local')) {
    console.error('✗ 找不到 .env.local，请先从 .env.local.example 复制并填入凭据')
    process.exit(1)
  }
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

function wrangler(wrArgs, opts = {}) {
  return execFileSync(process.execPath, [WRANGLER_JS, ...wrArgs], {
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env: process.env,
    ...opts,
  })
}

function putSecret(key, value) {
  wrangler(['pages', 'secret', 'put', key, `--project-name=${PROJECT_NAME}`], {
    stdio: ['pipe', 'inherit', 'inherit'],
    input: value + '\n',
  })
}

/** 列出已存在的 secret 名 */
function existingSecrets() {
  try {
    const out = wrangler(['pages', 'secret', 'list', '--project-name=' + PROJECT_NAME], {
      capture: true,
    })
    const names = new Set()
    for (const line of out.split(/\r?\n/)) {
      const m = /^\s*-\s*([A-Z0-9_]+):/.exec(line)
      if (m) names.add(m[1])
    }
    return names
  } catch {
    return new Set()
  }
}

/** 生成一个 URL-safe 随机串（字节数 → base64url 长度） */
function randomToken(bytes) {
  const buf = crypto.getRandomValues(new Uint8Array(bytes))
  let bin = ''
  for (const b of buf) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

loadEnvLocal()
for (const key of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
  if (!process.env[key]) {
    console.error(`✗ .env.local 缺少 ${key}`)
    process.exit(1)
  }
}

console.log(`\n▶ 目标 Pages 项目：${PROJECT_NAME}`)

// wrangler.toml 含 database_id，已 gitignore；仓库里只有模板。
// 新克隆的目录没有它，这里补上（database_id 由 db:migrate 写入）。
if (!existsSync('wrangler.toml')) {
  if (!existsSync('wrangler.toml.example')) {
    console.error('✗ 找不到 wrangler.toml.example 模板')
    process.exit(1)
  }
  writeFileSync('wrangler.toml', readFileSync('wrangler.toml.example', 'utf8'))
  console.log('  ✓ 已从模板生成 wrangler.toml')
}

const existing = existingSecrets()
if (existing.size > 0) {
  console.log(`  已有 secret：${[...existing].join(', ')}`)
}

const generated = new Map()

/**
 * 若 key 不存在（或显式 --rotate 它），用 generate 求值并放进 generated。
 */
async function plan(key, generate) {
  if (existing.has(key) && forceRotate !== key) {
    console.log(`  - ${key} 已存在，跳过（要覆盖用 --rotate ${key}）`)
    return
  }
  generated.set(key, await generate())
}

await plan('SESSION_SECRET', () => randomToken(32))
await plan('CRON_TOKEN', () => randomToken(32))
await plan('VAPID_SUBJECT', () => VAPID_SUBJECT)

// VAPID 公私钥必须成对生成：任何一个缺失或要轮换，就整对重来
const vapidNeeded =
  !existing.has('VAPID_PUBLIC_KEY') ||
  !existing.has('VAPID_PRIVATE_KEY') ||
  forceRotate === 'VAPID_PUBLIC_KEY' ||
  forceRotate === 'VAPID_PRIVATE_KEY'

if (vapidNeeded) {
  const keys = await generateVapidKeys()
  generated.set('VAPID_PUBLIC_KEY', keys.publicKey)
  generated.set('VAPID_PRIVATE_KEY', keys.privateKey)
}

if (generated.size === 0) {
  console.log('\n✓ 所有 secret 都已存在，无需改动')
  process.exit(0)
}

console.log(`\n▶ 写入 ${generated.size} 个 secret`)
for (const [key, value] of generated) {
  console.log(`  → ${key}`)
  putSecret(key, value)
}

console.log(`
════════════════════════════════════════════════════════════

  配置完成

  cron token 已写入 secret。Cloudflare 的 secret 是加密存储、只写不可读，
  所以这里必须把它显示出来，请现在就记下：

      ${generated.get('CRON_TOKEN') ?? '（本次未重新生成）'}

  到 cron-job.org 建一个每 5 分钟的任务：
      URL    = https://<你的域名>/api/cron
      方法   = POST
      Header = Authorization: Bearer <上面那串 token>

  下一步：
    1. npm run db:migrate:remote    # 建表（含 users）
    2. npm run add-user -- --label me   # 创建你自己，会打印登录口令
    3. npm run deploy

════════════════════════════════════════════════════════════
`)