/** GET /api/auth/session 查询当前是否已登录 */

import type { Env } from '../_lib/env'
import { json } from '../_lib/http'
import { requireSession } from '../_lib/auth-middleware'
import { getUser } from '../_lib/users-repo'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SESSION_SECRET
  if (!secret) return json({ ok: true, authenticated: false, configured: false })

  // requireSession 已经验过用户存在且未停用，这里只需取 label 用于展示
  const auth = await requireSession(request, env)
  if (!auth.ok || !auth.uid) return json({ ok: true, authenticated: false, configured: true })

  const user = await getUser(env.DB, auth.uid)
  if (!user) return json({ ok: true, authenticated: false, configured: true })

  return json({
    ok: true,
    authenticated: true,
    configured: true,
    user: { id: user.id, label: user.label },
  })
}