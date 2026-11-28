/**
 * 口令哈希：PBKDF2-HMAC-SHA256。
 *
 * 为什么不用明文比对（现在的单用户做法）：
 *   单用户时「口令 == 环境变量」就够了，因为环境变量本身就是密钥。
 *   多用户时必须存到数据库里，数据库里的东西必须不可逆，否则
 *   任何一个 D1 泄露（备份、误导出、SQL 注入）都等于所有人口令泄露。
 *
 * 为什么不用 bcrypt/argon2：
 *   Workers 运行时没有 Node 原生模块，bcrypt 需要 WebAssembly 版本，
 *   引入成本和包体积都高。PBKDF2 是 Web Crypto 内建的，零依赖。
 *   OWASP 对 PBKDF2-HMAC-SHA256 的建议下限是 600000 次迭代，
 *   但 Workers 免费版单请求 CPU 只有 10ms——10000 次约 2.6ms 是折中。
 *   配合「登录失败 5 次锁 15 分钟」，暴力破解成本仍然极高。
 *
 * 存储格式（一行文本，便于直接看库）：
 *   pbkdf2$<迭代次数>$<salt-base64url>$<hash-base64url>
 *
 * 迭代次数写在里面：以后想调高，新口令用新值，旧口令仍能校验。
 * 不需要「全量重算」这种迁移动作。
 */

/** 迭代次数。调高后只影响新生成的口令 */
export const PBKDF2_ITERATIONS = 10_000

const PREFIX = 'pbkdf2'
/** salt 长度：16 字节足够，PBKDF2 不需要更长的盐 */
const SALT_BYTES = 16
/** 派生密钥长度：32 字节（SHA-256 输出宽度） */
const KEY_BITS = 256

function b64urlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** 常量时间比较，避免通过响应时间判断「前缀对了多少」 */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

async function derive(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    KEY_BITS,
  )
  return new Uint8Array(bits)
}

/** 生成一条可入库的哈希串 */
export async function hashPassphrase(
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const hash = await derive(passphrase, salt, iterations)
  return `${PREFIX}$${iterations}$${b64urlEncode(salt)}$${b64urlEncode(hash)}`
}

/** 校验口令与哈希串是否匹配。格式非法一律返回 false，不抛错。 */
export async function verifyPassphrase(passphrase: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 4) return false
  const prefix = parts[0]
  const iterStr = parts[1]
  const saltB64 = parts[2]
  const hashB64 = parts[3]
  if (prefix !== PREFIX) return false
  if (iterStr === undefined || saltB64 === undefined || hashB64 === undefined) return false

  const iterations = Number(iterStr)
  // 上限保护：防止库里被塞进 iterations=999999999 把 CPU 打爆
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1_000_000) return false

  let salt: Uint8Array
  let expected: Uint8Array
  try {
    salt = b64urlDecode(saltB64)
    expected = b64urlDecode(hashB64)
  } catch {
    return false
  }
  if (salt.length === 0 || expected.length === 0) return false

  const actual = await derive(passphrase, salt, iterations)
  return timingSafeEqual(actual, expected)
}

/**
 * 一次「注定失败」的校验，用于用户不存在时消耗等量时间。
 *
 * 为什么需要：如果用户不存在就直接返回 401，攻击者能通过响应时间
 * 区分「没有这个用户」和「有这个用户但口令错」，从而枚举用户。
 * 这里跑一次真实的 PBKDF2，让两条路径耗时接近。
 */
export async function dummyVerify(passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
  const salt = new Uint8Array(SALT_BYTES) // 固定全零盐，只为消耗时间
  await derive(passphrase, salt, iterations)
}