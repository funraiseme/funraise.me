import type { Application, Context } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { limitEmail } from '../../guard.mts'
import { json, uuid } from '../../response-helpers.mts'
import { sendMessage } from '../../../services/accounts/email.mts'
import { revokeSession, endSessions, listSessions } from '../../../services/accounts/index.mts'
import { clearInbox, closeAccount } from '../../../services/accounts/closure.mts'
import {
  startDeletion,
  consumeDeletion,
  deletionRecipient,
  deletionMessage,
} from '../../../services/accounts/deletion-code.mts'
import { exportAccount } from '../../../services/accounts/export.mts'

export async function logout(ctx: Context, preview: boolean) {
  await revokeSession(ctx.cookies.get('funraise-session'))
  for (const cookie of ['funraise-session', 'preview-session']) {
    ctx.cookies.set(cookie, '', {
      expires: new Date(0),
      httpOnly: true,
      secure: !preview,
      sameSite: 'lax',
      path: '/',
    })
  }
  return ctx.json({ ok: true })
}

async function deletionIdentity(ctx: Context) {
  const user = await requireUser(ctx)
  if (user.role !== 'member') return ctx.throw(403, 'Member accounts only')
  return { id: user.id, session: ctx.cookies.get('funraise-session') ?? '' }
}

export function registerPrivacy(app: Application, preview: boolean) {
  app.route('/api/v1/me/sessions').get(async ctx => {
    const user = await requireUser(ctx)
    return ctx.json(await listSessions(user.id, ctx.cookies.get('funraise-session')))
  })
  app.route('/api/v1/me/end-sessions').post(async ctx => {
    const user = await requireUser(ctx)
    const body = await json(ctx)
    if (body.confirm !== true || typeof body.id !== 'string' || Object.keys(body).length !== 2)
      return ctx.throw(422, 'Confirmation required')
    if (body.id !== 'all') uuid(ctx, body.id)
    if (!(await endSessions(user.id, body.id, ctx.cookies.get('funraise-session'))))
      return ctx.throw(404, 'No active session')
    return body.id === 'all' ? logout(ctx, preview) : ctx.json({ ok: true })
  })
  app.route('/api/v1/me/export').get(async ctx => {
    const user = await requireUser(ctx)
    const cursor = ctx.query.cursor
    if (cursor !== undefined) {
      if (typeof cursor !== 'string') return ctx.throw(422, 'Invalid cursor')
      const parts = cursor.split('|')
      if (parts.length !== 3 || !/^[a-z]{1,20}$/u.test(parts[0]))
        return ctx.throw(422, 'Invalid cursor')
      uuid(ctx, parts[1])
      uuid(ctx, parts[2])
    }
    return ctx.json(await exportAccount(user.id, cursor))
  })
  app.route('/api/v1/me/clear-inbox').post(async ctx => {
    const user = await requireUser(ctx)
    const body = await json(ctx)
    if (body.confirm !== true || Object.keys(body).length !== 1)
      return ctx.throw(422, 'Confirmation required')
    await clearInbox(user.id)
    return ctx.json({ ok: true })
  })
  app.route('/api/v1/me/deletion-code').post(async ctx => {
    const { id, session } = await deletionIdentity(ctx)
    const recipient = await deletionRecipient(id)
    if (!recipient) return ctx.throw(409, 'Missing verified email')
    const limit = await limitEmail(recipient.address)
    if (limit.limited) {
      ctx.set('Retry-After', String(limit.retryAfterSeconds))
      return ctx.throw(429, 'Try again later')
    }
    const { code, challengeId } = await startDeletion(id, session)
    if (!preview) await sendMessage(recipient.address, deletionMessage(code, recipient.locale))
    return ctx.json({ challengeId, ...(preview && { previewCode: code }) })
  })
  app.route('/api/v1/me/delete').post(async ctx => {
    const { id, session } = await deletionIdentity(ctx)
    const body = await json(ctx)
    if (
      body.confirm !== true ||
      Object.keys(body).length !== 3 ||
      typeof body.challengeId !== 'string' ||
      !/^[a-f0-9]{48}$/u.test(body.challengeId) ||
      typeof body.code !== 'string' ||
      !/^\d{8}$/u.test(body.code)
    )
      return ctx.throw(422, 'Confirmation required')
    if (!(await consumeDeletion(id, session, body.challengeId, body.code)))
      return ctx.throw(403, 'Invalid deletion code')
    if (!(await closeAccount(id))) return ctx.throw(409, 'Pending account activity')
    return logout(ctx, preview)
  })
}
