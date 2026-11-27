/** POST /api/auth/logout 清除会话 Cookie */

import type { Env } from '../_lib/env'
import { json } from '../_lib/http'
import { buildClearCookie } from '../_lib/session'

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
  const secure = new URL(request.url).protocol === 'https:'
  return json({ ok: true }, 200, { 'set-cookie': buildClearCookie(secure) })
}