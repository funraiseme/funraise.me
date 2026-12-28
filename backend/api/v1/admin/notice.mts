import type { Application } from '@jongleberry/api-server'
import { resolvePaymentNotice } from '../../../services/payments/notice-review.mts'
import { json, requireStaff, text, uuid } from '../../response-helpers.mts'

export function registerNoticeRoute(app: Application) {
  app.route('/api/v1/admin/payments/:id/notice').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    const { attempt, claimedAt, decision } = body
    const reference = text(ctx, body.verificationReference, 128)
    if (
      Object.keys(body).length !== 4 ||
      typeof attempt !== 'number' ||
      !Number.isInteger(attempt) ||
      attempt < 1 ||
      attempt > 5 ||
      typeof claimedAt !== 'string' ||
      !Number.isFinite(Date.parse(claimedAt)) ||
      new Date(claimedAt).toISOString() !== claimedAt ||
      (decision !== 'accepted' && decision !== 'retry') ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference)
    )
      return ctx.throw(422, 'Invalid notice review')
    if (!(await resolvePaymentNotice(user.id, chargeId, attempt, claimedAt, decision, reference)))
      return ctx.throw(409, 'Notice unavailable')
    return ctx.json({ ok: true })
  })
}
