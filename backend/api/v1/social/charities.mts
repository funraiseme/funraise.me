import type { Application, Context } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'
import {
  charityLimits,
  pendingApplications,
  reviewApplication,
  submitApplication,
} from '../../../services/social/charities.mts'

function website(ctx: Context, value: unknown) {
  const raw = text(ctx, value, charityLimits.website)
  const url = URL.parse(raw)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !url.hostname.includes('.') ||
    url.href.length > charityLimits.website ||
    url.search ||
    url.hash
  ) {
    return ctx.throw(422, 'Expected a public HTTPS website without credentials, query or fragment')
  }
  return url.href
}

function field(ctx: Context, value: unknown, limit: number) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.includes('\u0000') ||
    Array.from(value.trim()).length > limit
  ) {
    return ctx.throw(422, 'Invalid application field')
  }
  return value.trim()
}

export function registerCharityRoutes(app: Application) {
  app.route('/api/v1/topics/:id/applications').post(async ctx => {
    const actor = await requireUser(ctx)
    const body = await json(ctx)
    const ein = text(ctx, body.ein, 10)
    if (!/^\d{2}-?\d{7}$/u.test(ein) || ein.replace('-', '') === '000000000')
      return ctx.throw(422, 'Invalid EIN')
    const result = await submitApplication(actor.id, uuid(ctx, ctx.params.id), {
      legalName: field(ctx, body.legalName, charityLimits.legalName),
      ein: ein.replace('-', ''),
      website: website(ctx, body.website),
      evidence: field(ctx, body.evidence, charityLimits.evidence),
    })
    if (!result) return ctx.throw(409, 'Application unavailable')
    ctx.setStatus(201)
    return ctx.json(result)
  })
  app.route('/api/v1/admin/charity-applications').get(async ctx => {
    const actor = await requireStaff(ctx, true)
    return ctx.json(await pendingApplications(actor.id, cursor(ctx)))
  })
  app.route('/api/v1/admin/charity-applications/:id').post(async ctx => {
    const actor = await requireStaff(ctx, true)
    const body = await json(ctx)
    if (body.action !== 'approve' && body.action !== 'reject')
      return ctx.throw(422, 'Invalid decision')
    const reason = body.action === 'reject' ? field(ctx, body.reason, charityLimits.reason) : null
    const ok = await reviewApplication(actor.id, uuid(ctx, ctx.params.id), reason)
    if (!ok) return ctx.throw(409, 'Application unavailable or EIN already approved')
    return ctx.json({ ok })
  })
}
