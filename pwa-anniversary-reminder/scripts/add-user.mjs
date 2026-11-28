#!/usr/bin/env node
/**
 * 增加一个用户。
 *
 * 用法：
 *   node scripts/add-user.mjs --label wife              # 写远程 D1
 *   node scripts/add-user.mjs --label wife --local      # 写本地 D1（开发用）
 *   node scripts/add-user.mjs --label wife --pass 自定口令
 *   node scripts/add-user.mjs --list                    # 看现有用户
 *   node scripts/add-user.mjs --label wife --disable    # 停用（保留数据）
 *   node scripts/add-user.mjs --label wife --enable     # 重新启用
 *
 * 为什么用脚本而不是网页后台：
 *   加人是低频、需要信任的操作。放个管理界面等于多一个攻击面
 *   （一旦会话被盗，攻击者能给自己加号）。在你自己的电脑上跑脚本，
 *   凭据不出本机。
 *
 * 口令只显示一次：D1 里存的是 PBKDF2 哈希，不可逆。
 * 忘了就用 --reset-pass 重设。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { hashPassphrase } from '../shared/passphrase.ts'

const D1_NAME = process.env.CF_D1_NAME || 'anniversary-db'
const WRANGLER_JS = 'node_modules/wrangler/bin/wrangler.js'

// ---------------------------------------------------------------- 参数解析

function parseArgs(argv) {
  const out = { remote: true, label: null, pass: null, list: false, mode: 'add' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--local') out.remote = false
    else if (a === '--remote') out.remote = true
    else if (a === '--list') out.list = true
    else if (a === '--disable') out.mode = 'disable'
    else if (a === '--enable') out.mode = 'enable'
    else if (a === '--reset-pass') out.mode = 'reset'
    else if (a === '--label') out.label = argv[++i]
    else if (a === '--pass') out.pass = argv[++i]
    else if (a.startsWith('--label=')) out.label = a.slice(8)
    else if (a.startsWith('--pass=')) out.pass = a.slice(7)
    else if (a === '--help' || a === '-h') out.mode = 'help'
    else {
      console.error(`✗ 不认识的参数: ${a}`)
      process.exit(1)
    }
  }
  return out
}

// ---------------------------------------------------------------- 环境

function loadEnvLocal() {
  if (!existsSync('.env.local')) return
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

function wrangler(args, opts = {}) {
  return execFileSync(process.execPath, [WRANGLER_JS, ...args], {
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env: process.env,
    ...opts,
  })
}

/**
 * 执行一条 SQL 并返回解析后的行。
 *
 * wrangler d1 execute 的输出格式会随版本变化（--json / 默认表格），
 * 这里统一用 --json，取 results 数组。
 */
function d1Query(sql, remote) {
  const args = ['d1', 'execute', D1_NAME, '--command', sql, '--json']
  if (remote) args.push('--remote')
  else args.push('--local')

  const out = wrangler(args, { capture: true })
  // wrangler 可能在 JSON 前后夹杂提示行，截取第一个 [ 到最后一个 ]
  const start = out.indexOf('[')
  const end = out.lastIndexOf(']')
  if (start < 0 || end < start) return []
  const parsed = JSON.parse(out.slice(start, end + 1))
  // 结构：[{ results: [...], success: true, meta: {...} }]
  if (Array.isArray(parsed) && parsed[0] && Array.isArray(parsed[0].results)) {
    return parsed[0].results
  }
  return []
}

/** SQL 字符串字面量转义（只用于我们自己生成的值，仍按规范转义） */
function sqlStr(v) {
  return `'${String(v).replace(/'/g, "''")}'`
}

/** 生成口令：9 字节 base64url ≈ 12 字符，纯字母数字，手输不痛苦 */
function randomToken(bytes) {
  const buf = crypto.getRandomValues(new Uint8Array(bytes))
  let bin = ''
  for (const b of buf) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** label 只允许安全字符：它会出现在 CLI 参数和 SQL 里 */
function validLabel(label) {
  return typeof label === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(label)
}

// ---------------------------------------------------------------- 主流程

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  loadEnvLocal()

  const target = opts.remote ? '远程 D1' : '本地 D1'
  const flag = opts.remote ? '--remote' : '--local'

  if (opts.mode === 'help') {
    console.log(`用法：
  node scripts/add-user.mjs --label <名字> [--pass <口令>] [--local]
  node scripts/add-user.mjs --list [--local]
  node scripts/add-user.mjs --label <名字> --disable|--enable|--reset-pass [--local]

默认写远程 D1（线上生效）。--local 只影响本地开发副本。`)
    return
  }

  if (opts.list) {
    const rows = d1Query(
      'SELECT label, disabled, created_at FROM users ORDER BY created_at ASC',
      opts.remote,
    )
    if (rows.length === 0) {
      console.log(`\n${target} 里还没有任何用户。\n`)
      return
    }
    console.log(`\n${target} 的用户：\n`)
    for (const r of rows) {
      const state = r.disabled ? '已停用' : '启用'
      console.log(`  ${String(r.label).padEnd(16)} ${state}  ${r.created_at}`)
    }
    console.log()
    return
  }

  if (!validLabel(opts.label)) {
    console.error('✗ --label 必须是 1–32 位字母、数字、下划线或短横线')
    process.exit(1)
  }
  const label = opts.label

  const existing = d1Query(
    `SELECT id, disabled FROM users WHERE label = ${sqlStr(label)}`,
    opts.remote,
  )
  const found = existing[0] ?? null

  // ---- 停用 / 启用 ----
  if (opts.mode === 'disable' || opts.mode === 'enable') {
    if (!found) {
      console.error(`✗ 找不到用户 ${label}`)
      process.exit(1)
    }
    const value = opts.mode === 'disable' ? 1 : 0
    d1Query(`UPDATE users SET disabled = ${value} WHERE label = ${sqlStr(label)}`, opts.remote)
    console.log(`\n✓ 已${opts.mode === 'disable' ? '停用' : '启用'} ${label}（${target}）`)
    if (opts.mode === 'disable') {
      console.log('  该用户手里的 Cookie 会在下次请求时失效（session 端点会查 disabled）。')
    }
    return
  }

  // ---- 改口令 / 新建 ----
  if (opts.mode === 'reset' && !found) {
    console.error(`✗ 找不到用户 ${label}，无法重设口令`)
    process.exit(1)
  }
  if (opts.mode === 'add' && found) {
    console.error(`✗ 用户 ${label} 已存在。改口令用 --reset-pass，改名请先 --disable`)
    process.exit(1)
  }

  const passphrase = opts.pass || randomToken(9)
  if (passphrase.length < 8) {
    console.error('✗ 口令至少 8 位')
    process.exit(1)
  }
  const hash = await hashPassphrase(passphrase)

  let newUserId = null

  if (opts.mode === 'reset') {
    d1Query(
      `UPDATE users SET pass_hash = ${sqlStr(hash)} WHERE label = ${sqlStr(label)}`,
      opts.remote,
    )
    console.log(`\n✓ 已重设 ${label} 的口令（${target}）`)
  } else {
    newUserId = crypto.randomUUID()
    const now = new Date().toISOString()
    d1Query(
      `INSERT INTO users (id, label, pass_hash, created_at)
       VALUES (${sqlStr(newUserId)}, ${sqlStr(label)}, ${sqlStr(hash)}, ${sqlStr(now)})`,
      opts.remote,
    )
    console.log(`\n✓ 已创建用户 ${label}（${target}）`)
  }

  // 认领无主数据：从单用户版本升级时，旧提醒和旧订阅 owner_id 为 NULL。
  //
  // 只在新建用户时做，且只划给刚创建的那个用户——
  // 否则后来加的第二个用户会把第一个人的数据抢走。
  // 判据是 owners IS NULL，已认领过的行不会被再次改动。
  if (newUserId) {
    const orphans = d1Query(
      'SELECT count(*) AS n FROM reminders WHERE owner_id IS NULL',
      opts.remote,
    )
    const orphanCount = Number(orphans[0]?.n ?? 0)
    if (orphanCount > 0) {
      d1Query(
        `UPDATE reminders SET owner_id = ${sqlStr(newUserId)} WHERE owner_id IS NULL`,
        opts.remote,
      )
      d1Query(
        `UPDATE push_subscriptions SET owner_id = ${sqlStr(newUserId)} WHERE owner_id IS NULL`,
        opts.remote,
      )
      console.log(`  已把 ${orphanCount} 条旧提醒及其订阅划给 ${label}`)
    }
  }

  console.log(`
════════════════════════════════════════════════════════════

  口令（请现在发给对方，之后不会再显示）：

      ${passphrase}

  对方打开 https://<你的域名> 输入这串即可登录。
  每个用户只能看到自己的纪念日；推送只发到各自的设备。

  忘掉口令时：node scripts/add-user.mjs --label ${label} --reset-pass ${flag}

════════════════════════════════════════════════════════════
`)
}

main().catch((e) => {
  console.error('✗ 失败:', e?.stdout || e?.message || e)
  process.exit(1)
})