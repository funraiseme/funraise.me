import { logout, registerPrivacy } from './privacy.mts'
import { limitEmail } from '../../guard.mts'
import type { Application } from '@jongleberry/api-server'
import { normalizeLocale } from '@vouchington/localization'
import { optionalUser, requireUser } from '../../auth.mts'
import { cursor, uuid } from '../../response-helpers.mts'
import { withdrawnPledges } from '../../../services/accounts/withdrawn-pledges.mts'
import { pledgeDashboard, pledgeHistory } from '../../../services/accounts/pledges.mts'
import {
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { sendMessage, signInMessage } from '../../../services/accounts/email.mts'

export function registerAccounts(app: Application, preview: boolean) {
  registerPrivacy(app, preview)
  app.route('/api/v1/me').get(async ctx => ctx.json({ user: await optionalUser(ctx), preview }))
  app.route('/api/v1/me/withdrawn-pledges').get(async ctx => {
    const user = await requireUser(ctx)
    ctx.set('Cache-Control', 'private, no-store')
    return ctx.json(await withdrawnPledges(user.id, cursor(ctx)))
  })
  app.route('/api/v1/me/pledges').get(async ctx => {
    const user = await requireUser(ctx)
    const value = ctx.query.cursor
    if (value !== undefined) {
      if (typeof value !== 'string') return ctx.throw(422, 'Invalid cursor')
      const parts = value.split('|')
      if (parts.length !== 3 || !/^\d{16}$/u.test(parts[0])) return ctx.throw(422, 'Invalid cursor')
      uuid(ctx, parts[1])
      uuid(ctx, parts[2])
    }
    const history = ctx.query.history
    if (
      history !== undefined &&
      history !== 'active' &&
      history !== 'expiring' &&
      history !== 'expired' &&
      history !== 'processing' &&
      history !== 'receipts' &&
      history !== 'problems' &&
      history !== 'previous'
    )
      return ctx.throw(422, 'Invalid history filter')
    ctx.set('Cache-Control', 'private, no-store')
    if (ctx.query.overview === '1') return ctx.json(await pledgeDashboard(user.id, value, history))
    return ctx.json(await pledgeHistory(user.id, value, history))
  })
  app.route('/api/v1/auth/challenges').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const body = await ctx.request.json<{ email?: unknown; name?: unknown; locale?: unknown }>()
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (
      email.length > 254 ||
      !/^[^@\s]+@[^@.\s]+(?:\.[^@.\s]+)+$/u.test(email) ||
      !name ||
      name.length > 80
    ) {
      return ctx.throw(422, 'Invalid account details')
    }
    if (preview && !email.endsWith('@example.test'))
      return ctx.throw(422, 'Use an @example.test address')
    const limit = await limitEmail(email)
    if (limit.limited) {
      ctx.set('Retry-After', String(limit.retryAfterSeconds))
      return ctx.throw(429, 'Try again later')
    }
    const locale =
      typeof body.locale === 'string' && normalizeLocale(body.locale) === 'es' ? 'es' : 'en'
    const { code, challengeId } = await startChallenge(email, name, locale)
    if (!preview) await sendMessage(email, signInMessage(code, locale))
    return ctx.json({ challengeId, ...(preview && { previewCode: code }) })
  })
  app.route('/api/v1/auth/sessions').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const body = await ctx.request.json<{ challengeId?: unknown; code?: unknown }>()
    if (
      typeof body?.challengeId !== 'string' ||
      !/^[a-f0-9]{48}$/u.test(body.challengeId) ||
      typeof body.code !== 'string' ||
      !/^\d{8}$/u.test(body.code)
    )
      return ctx.throw(422, 'Invalid code')
    const verified = await verifyChallenge(body.challengeId, body.code)
    if (!verified) return ctx.throw(401, 'Unauthorized')
    await revokeSession(ctx.cookies.get('funraise-session'))
    ctx.cookies.set('funraise-session', verified.session, {
      httpOnly: true,
      secure: !preview,
      sameSite: 'lax',
      path: '/',
    })
    return ctx.json({ user: verified.account })
  })
  app.route('/api/v1/auth/logout').post(ctx => logout(ctx, preview))
}
