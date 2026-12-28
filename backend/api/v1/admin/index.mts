import { requestRelease, decideRelease } from '../../../services/payments/disputes.mts'
import { requestGrant, decideGrant } from '../../../services/payments/grants.mts'
import { paymentOperations } from '../../../services/admin/payments.mts'
import { petitionError } from '../../petition-error.mts'
import type { Application } from '@jongleberry/api-server'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'
import {
  completionSettings,
  setRole,
  staffAccounts,
  staffPetitions,
  suspend,
} from '../../../services/admin/index.mts'
import {
  approveCompletion,
  requestCollection,
  setCompletionPermission,
} from '../../../services/petitions/completion.mts'

export function registerAdminRoutes(app: Application) {
  app.route('/api/v1/admin/payments').get(async ctx => {
    await requireStaff(ctx, true)
    ctx.set('Cache-Control', 'private, no-store')
    const state = ctx.query.state
    if (
      state !== undefined &&
      (typeof state !== 'string' ||
        ![
          'ready',
          'submitted',
          'settled',
          'declined',
          'uncertain',
          'refunds',
          'review',
          'disputes',
        ].includes(state))
    ) {
      return ctx.throw(422, 'Unknown payment state')
    }
    return ctx.json(await paymentOperations(state, cursor(ctx)))
  })
  app.route('/api/v1/admin/payments/:id/disputes').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const chargeId = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    const reviewId = uuid(ctx, body.reviewId)
    const fields = Object.keys(body).length
    if (body.verificationReference !== undefined) {
      const reference = text(ctx, body.verificationReference, 128)
      if (fields !== 2 || !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/u.test(reference))
        return ctx.throw(422, 'Invalid verification reference')
      const id = await requestRelease(user.id, chargeId, reviewId, reference)
      if (!id) return ctx.throw(409, 'Dispute release unavailable')
      return ctx.json({ id })
    }
    const requestId = uuid(ctx, body.requestId)
    const { action } = body
    if (fields !== 3 || (action !== 'approve' && action !== 'cancel'))
      return ctx.throw(422, 'Invalid decision')
    if (!(await decideRelease(user.id, chargeId, reviewId, requestId, action)))
      return ctx.throw(409, 'Dispute hold unchanged')
    return ctx.json({ ok: true })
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
    const { action } = await json(ctx)
    if (action !== 'approve' && action !== 'cancel') return ctx.throw(422, 'Invalid decision')
    if (!(await decideGrant(user.id, chargeId, grantId, action)))
      return ctx.throw(409, 'Grant unchanged')
    return ctx.json({ ok: true })
  })
  app.route('/api/v1/admin/accounts').get(async ctx => {
    await requireStaff(ctx, true)
    return ctx.json(await staffAccounts(cursor(ctx)))
  })
  app.route('/api/v1/admin/accounts/:id').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const id = uuid(ctx, ctx.params.id)
    const { role, suspended } = await json(ctx)
    if (typeof suspended === 'boolean') {
      if (!(await suspend(user.id, id, suspended))) return ctx.throw(409, 'Account unchanged')
    } else if (role === 'member' || role === 'staff' || role === 'moderator') {
      if (!(await setRole(user.id, id, role))) return ctx.throw(409, 'Account unchanged')
    } else return ctx.throw(422, 'Invalid account change')
    return ctx.json({ ok: true })
  })
  app.route('/api/v1/admin/petitions').get(async ctx => {
    await requireStaff(ctx)
    return ctx.json(await staffPetitions(cursor(ctx)))
  })
  app
    .route('/api/v1/admin/permissions')
    .get(async ctx => {
      await requireStaff(ctx)
      return ctx.json(await completionSettings())
    })
    .post(async ctx => {
      const user = await requireStaff(ctx, true)
      const { role, enabled } = await json(ctx)
      if ((role !== 'staff' && role !== 'moderator') || typeof enabled !== 'boolean') {
        return ctx.throw(422, 'Invalid permission')
      }
      await setCompletionPermission(user.id, role, enabled)
      return ctx.json({ ok: true })
    })
  app.route('/api/v1/admin/petitions/:id/completion').post(async ctx => {
    const user = await requireStaff(ctx)
    const id = uuid(ctx, ctx.params.id)
    const evidence = text(ctx, (await json(ctx)).evidence, 4000)
    if (!(await completionSettings()).permissions[user.role]) return ctx.throw(403, 'Forbidden')
    try {
      await approveCompletion(user.id, id, evidence)
    } catch (err) {
      return petitionError(ctx, err)
    }
    return ctx.json({ ok: true })
  })
  app.route('/api/v1/admin/petitions/:id/collection').post(async ctx => {
    const user = await requireStaff(ctx, true)
    const id = uuid(ctx, ctx.params.id)
    try {
      await requestCollection(user.id, id)
    } catch (err) {
      return petitionError(ctx, err)
    }
    return ctx.json({ ok: true })
  })
}
