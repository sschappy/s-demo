/** GET /api/auth/session 查询当前是否已登录 */

import type { Env } from '../_lib/env'
import { json } from '../_lib/http'
import { COOKIE_NAME, readCookie, verifySessionCookie } from '../_lib/session'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SESSION_SECRET
  if (!secret) return json({ ok: true, authenticated: false, configured: false })

  const cookie = readCookie(request.headers.get('cookie'), COOKIE_NAME)
  const authenticated = await verifySessionCookie(cookie, secret, Date.now())
  return json({ ok: true, authenticated, configured: true })
}