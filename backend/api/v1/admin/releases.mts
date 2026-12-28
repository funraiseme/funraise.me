import { requestRelease, decideRelease } from '../../../services/payments/disputes.mts'
import {
  requestRefundRelease,
  decideRefundRelease,
} from '../../../services/payments/refund-releases.mts'
import type { Application, Context } from '@jongleberry/api-server'
import { json, requireStaff, text, uuid } from '../../response-helpers.mts'

function releaseInput(
  ctx: Context,
  body: Record<string, unknown>,
): { reference: string } | { requestId: string; action: 'approve' | 'cancel' } {
  const fields = Object.keys(body).length
  if (body.verificationReference !== undefined) {
    const reference = text(ctx, body.verificationReference, 128)
    if (fields !== 1 || !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference))
      return ctx.throw(422, 'Invalid verification reference')
    return { reference }
  }
  const requestId = uuid(ctx, body.requestId)
  const { action } = body
  if (fields !== 2 || (action !== 'approve' && action !== 'cancel'))
    return ctx.throw(422, 'Invalid decision')
  return { requestId, action }
}

export function registerReleaseRoutes(app: Application) {
  app.route('/api/v1/admin/payments/:id/disputes').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const { reviewId: review, ...body } = await json(ctx)
    const reviewId = uuid(ctx, review)
    const input = releaseInput(ctx, body)
    if ('reference' in input) {
      const id = await requestRelease(user.id, chargeId, reviewId, input.reference)
      if (!id) return ctx.throw(409, 'Dispute release unavailable')
      return ctx.json({ id })
    }
    if (!(await decideRelease(user.id, chargeId, reviewId, input.requestId, input.action)))
      return ctx.throw(409, 'Dispute hold unchanged')
    return ctx.json({ ok: true })
  })
  app.route('/api/v1/admin/payments/:id/refunds').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const input = releaseInput(ctx, await json(ctx))
    if ('reference' in input) {
      const id = await requestRefundRelease(user.id, chargeId, input.reference)
      if (!id) return ctx.throw(409, 'Refund release unavailable')
      return ctx.json({ id })
    }
    if (!(await decideRefundRelease(user.id, chargeId, input.requestId, input.action)))
      return ctx.throw(409, 'Refund hold unchanged')
    return ctx.json({ ok: true })
  })
}
