/**
 * 会话相关：把 worker/auth.ts 的纯函数重新导出，并补上 Cookie 名称常量。
 *
 * 单独一层是为了让 Functions 侧的 import 路径稳定——
 * 以后把 worker/auth.ts 挪位置，只改这里。
 */

export {
  COOKIE_NAME,
  buildClearCookie,
  buildSessionSetCookie,
  createSessionCookie,
  passphraseMatches,
  readCookie,
  verifySessionCookie,
} from '../../../worker/auth'