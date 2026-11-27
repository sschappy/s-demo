#!/usr/bin/env node
/**
 * 一键建库并应用迁移。
 *
 * 做的事：
 *   1. 读取 .env.local 里的凭据
 *   2. 建 D1 数据库（若已存在则跳过）
 *   3. 把返回的 database_id 写回 wrangler.toml
 *   4. 应用 migrations/ 下的 SQL
 *
 * 为什么要有这个脚本：
 *   `wrangler d1 create` 会打印一段 JSON 让你手动粘进 wrangler.toml，
 *   而粘错 database_id 的表现是「部署成功但端点 500，报 DB 绑定不存在」，
 *   排查起来毫无线索。这里自动写回，避免手抄。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const DB_NAME = process.env.CF_D1_NAME || 'pwa-spike-push-db'
const WRANGLER_JS = 'node_modules/wrangler/bin/wrangler.js'

function loadEnvLocal() {
  if (!existsSync('.env.local')) {
    console.error('✗ 找不到 .env.local，请从 .env.local.example 复制并填入凭据')
    process.exit(1)
  }
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

// Node 26 禁止直接 spawn .cmd，所以走 wrangler 的 JS 入口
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

step(`查找数据库 ${DB_NAME}`)
let dbId = null
try {
  const list = wrangler(['d1', 'list', '--json'], { capture: true })
  const dbs = JSON.parse(list)
  const found = dbs.find((d) => d.name === DB_NAME)
  if (found) {
    dbId = found.uuid
    ok(`已存在，id = ${dbId}`)
  } else {
    ok('不存在，准备创建')
  }
} catch (e) {
  console.error('  ✗ 无法列出数据库（检查 token 的 D1/Edit 权限）')
  console.error(String(e.stdout || '') + String(e.stderr || ''))
  process.exit(1)
}

if (!dbId) {
  step('创建数据库')
  const out = wrangler(['d1', 'create', DB_NAME], { capture: true })
  // wrangler 的输出格式在不同版本间变过：
  //   TOML 片段：database_id = "..."
  //   JSON 片段：{"database_id": "..."}
  // 两种都要匹配，否则新用户会卡在「创建成功但解析不到 id」。
  const m =
    /database_id\s*=\s*"([0-9a-f-]{36})"/.exec(out) ||
    /"database_id"\s*:\s*"([0-9a-f-]{36})"/.exec(out)
  if (!m) {
    console.error('  ✗ 创建成功但没能解析出 database_id，请手动查看输出：')
    console.error(out)
    process.exit(1)
  }
  dbId = m[1]
  ok(`已创建，id = ${dbId}`)
}

step('生成 wrangler.toml')
// wrangler.toml 含「你的」database_id，已 gitignore；仓库里只有模板。
// 首次运行时从模板生成，之后只更新 id 那一行。
if (!existsSync('wrangler.toml')) {
  if (!existsSync('wrangler.toml.example')) {
    console.error('  ✗ 找不到 wrangler.toml.example 模板')
    process.exit(1)
  }
  writeFileSync('wrangler.toml', readFileSync('wrangler.toml.example', 'utf8'))
  ok('已从模板生成 wrangler.toml')
}

let toml = readFileSync('wrangler.toml', 'utf8')
if (/database_id\s*=\s*"REPLACE_WITH_YOUR_D1_ID"/.test(toml)) {
  toml = toml.replace(/database_id\s*=\s*"REPLACE_WITH_YOUR_D1_ID"/, `database_id = "${dbId}"`)
  writeFileSync('wrangler.toml', toml)
  ok('已写入 database_id')
} else {
  const current = /database_id\s*=\s*"([0-9a-f-]{36})"/.exec(toml)
  if (current && current[1] !== dbId) {
    toml = toml.replace(/database_id\s*=\s*"[0-9a-f-]{36}"/, `database_id = "${dbId}"`)
    writeFileSync('wrangler.toml', toml)
    ok(`已更新 database_id（旧值 ${current[1]} → ${dbId}）`)
  } else {
    ok('database_id 已是最新，无需改动')
  }
}

step('应用迁移')
wrangler(['d1', 'migrations', 'apply', DB_NAME, '--remote'])
ok('迁移完成')

console.log(`
════════════════════════════════════════════════════════════

  数据库就绪：${DB_NAME}
  ID: ${dbId}

  下一步：npm run vapid   （生成 VAPID 密钥并写入 Pages secret）

════════════════════════════════════════════════════════════
`)