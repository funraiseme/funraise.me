import { petitionProgress } from '../../../services/petitions/progress.mts'
import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { petitionError } from '../../petition-error.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'
import {
  memberFulfillment,
  pendingFulfillment,
  resolveFulfillment,
  submitFulfillment,
} from '../../../services/petitions/fulfillment.mts'

export function registerFulfillment(app: Application) {
  app.route('/api/v1/petitions/:id/progress').get(async ctx => {
    const result = await petitionProgress(uuid(ctx, ctx.params.id))
    if (!result) return ctx.throw(404, 'Petition not found')
    return ctx.json(result)
  })
  app
    .route('/api/v1/petitions/:id/fulfillment')
    .get(async ctx => {
      const user = await requireUser(ctx)
      const result = await memberFulfillment(user.id, uuid(ctx, ctx.params.id), cursor(ctx))
      if (!result) return ctx.throw(404, 'Petition not found')
      return ctx.json(result)
    })
    .post(async ctx => {
      const user = await requireUser(ctx)
      const petition = uuid(ctx, ctx.params.id)
      const { kind, body } = await json(ctx)
      if (kind !== 'evidence' && kind !== 'challenge')
        return ctx.throw(422, 'Unknown submission type')
      const statement = text(ctx, body, 4000)
      const result = await submitFulfillment(user.id, petition, kind, statement).catch(
        (err: unknown) => petitionError(ctx, err),
      )
      if (!result) return ctx.throw(409, 'Submission unavailable')
      ctx.setStatus(201)
      return ctx.json(result)
    })
  app.route('/api/v1/admin/fulfillment').get(async ctx => {
    const staff = await requireStaff(ctx)
    return ctx.json(await pendingFulfillment(staff.id, cursor(ctx)))
  })
  app.route('/api/v1/admin/petitions/:id/fulfillment/:submission').post(async ctx => {
    const staff = await requireStaff(ctx)
    const petition = uuid(ctx, ctx.params.id)
    const id = uuid(ctx, ctx.params.submission)
    const { decision, reason } = await json(ctx)
    if (decision !== 'accept' && decision !== 'dismiss') return ctx.throw(422, 'Invalid decision')
    const resolved = await resolveFulfillment(
      staff.id,
      petition,
      id,
      decision,
      text(ctx, reason, 4000),
    ).catch((err: unknown) => petitionError(ctx, err))
    if (!resolved) return ctx.throw(409, 'Review unavailable')
    return ctx.json({ ok: true })
  })
}
