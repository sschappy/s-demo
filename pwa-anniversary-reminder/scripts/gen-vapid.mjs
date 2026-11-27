#!/usr/bin/env node
/**
 * 生成 VAPID 密钥对，并可选地直接写入 Cloudflare Pages secret。
 *
 * 用法：
 *   node scripts/gen-vapid.mjs --apply            # 生成一对并直接写入 Pages secrets（推荐）
 *   node scripts/gen-vapid.mjs                    # 只生成，把两个变量打在屏幕上（手动复制）
 *
 * 为什么不能分两次单独生成公钥/私钥：
 *   ECDSA P-256 的私钥 d 与公钥 (x, y) 是绑定的。分两次跑会得到两组
 *   互不匹配的密钥，表现是「推送发出去了但被推送服务 401 拒绝」——
 *   最难查的一类故障。所以这个脚本一次生成一对，然后在同一个进程里
 *   分两次写入，保证配对。
 *
 * 安全：
 *   --apply 模式下私钥通过 stdin 交给 wrangler，不写本地文件、不回显。
 *   默认模式下会打印私钥——只在你自己可控的终端里用。
 */

import { execFileSync } from 'node:child_process'
import { generateVapidKeys } from '../worker/push.ts'

const PROJECT_NAME = process.env.CF_PAGES_PROJECT || 'anniversary'
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com'

const args = new Set(process.argv.slice(2))
const { publicKey, privateKey } = await generateVapidKeys()

/** 把值通过 stdin 交给 wrangler pages secret put，避免出现在命令行历史里 */
function putSecret(key, value) {
  // Windows 下 npx 是 .cmd，必须显式带上扩展名，才能不用 shell:true
  // （shell:true + 参数不做转义，是安全隐患，踩过 DEP0190 告警）
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  execFileSync(
    npx,
    ['wrangler', 'pages', 'secret', 'put', key, `--project-name=${PROJECT_NAME}`],
    {
      input: value + '\n',
      stdio: ['pipe', 'inherit', 'inherit'],
      env: process.env,
    },
  )
}

if (args.has('--apply')) {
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

  VAPID 公钥（可公开，前端订阅时要用，也已写入 secret）：

  ${publicKey}

  私钥已写入 secret，不在此显示。

════════════════════════════════════════════════════════════
`)
} else {
  // 只有显式要求时才打印私钥
  const showPrivate = args.has('--show-private')
  process.stdout.write(`
VAPID_PUBLIC_KEY=${publicKey}
${showPrivate ? `VAPID_PRIVATE_KEY=${privateKey}\n` : 'VAPID_PRIVATE_KEY=<已省略，加 --show-private 才会显示>\n'}
`)
  if (!showPrivate) {
    process.stdout.write(`
推荐直接用：node scripts/gen-vapid.mjs --apply
（会自动把私钥经 stdin 写入 Pages secret，不落在磁盘上）
`)
  }
}