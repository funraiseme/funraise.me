import {
  grantTransferRelease,
  releaseGrantTransfer,
} from '../../../services/payments/grant-transfer-release.mts'
import {
  requestGrant,
  decideGrant,
  startGrantTransfer,
} from '../../../services/payments/grants.mts'
import { grantAllocations } from '../../../services/admin/allocations.mts'
import type { Application } from '@jongleberry/api-server'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'

export function registerGrantRoutes(app: Application) {
  app.route('/api/v1/admin/grants/:grantId/release').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    await requireStaff(ctx, true)
    const release = await grantTransferRelease(uuid(ctx, ctx.params.grantId))
    if (!release) return ctx.throw(404, 'Release unavailable')
    return ctx.json({ release })
  })
  app.route('/api/v1/admin/grants').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    await requireStaff(ctx, true)
    return ctx.json(await grantAllocations(cursor(ctx)))
  })
  app.route('/api/v1/admin/payments/:id/grants').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const { usdCents, verificationReference } = await json(ctx)
    const reference = text(ctx, verificationReference, 128)
    if (
      typeof usdCents !== 'number' ||
      !Number.isSafeInteger(usdCents) ||
      usdCents <= 0 ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference)
    )
      return ctx.throw(422, 'Invalid allocation')
    const id = await requestGrant(user.id, chargeId, usdCents, reference)
    if (!id) return ctx.throw(409, 'Grant unavailable')
    return ctx.json({ id })
  })
  app.route('/api/v1/admin/payments/:id/grants/:grantId').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const grantId = uuid(ctx, ctx.params.grantId)
    // One MiB of base64-encoded evidence plus the decision fields.
    const input = await json(ctx, 1_410_000)
    const { action, reference } = input
    if (action === 'release') {
      const status = await releaseGrantTransfer(user.id, chargeId, grantId, input)
      if (status === 'invalid') return ctx.throw(422, 'Bank confirmation required')
      if (status !== 'released') return ctx.throw(409, 'Transfer unavailable')
      return ctx.json({ ok: true })
    }
    if (action === 'start') {
      if (typeof reference !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference))
        return ctx.throw(422, 'Invalid transfer reference')
      if (!(await startGrantTransfer(user.id, chargeId, grantId, reference)))
        return ctx.throw(409, 'Transfer unavailable')
      return ctx.json({ ok: true })
    }
    if (action !== 'approve' && action !== 'cancel') return ctx.throw(422, 'Invalid decision')
    if (!(await decideGrant(user.id, chargeId, grantId, action)))
      return ctx.throw(409, 'Grant unchanged')
    return ctx.json({ ok: true })
  })
}
