import { registerProcessorRoutes } from './processor.mts'
import { adminOverview } from '../../../services/admin/overview.mts'
import { registerEligibility } from './eligibility.mts'
import { decisions } from '../../../services/admin/audit.mts'
import { registerStatementRoute } from './statement.mts'
import { registerNoticeRoute } from './notice.mts'
import { registerReleaseRoutes } from './releases.mts'
import {
  requestGrant,
  decideGrant,
  startGrantTransfer,
} from '../../../services/payments/grants.mts'
import { grantAllocations } from '../../../services/admin/allocations.mts'
import { paymentOperations } from '../../../services/admin/payments.mts'
import { petitionError } from '../../petition-error.mts'
import type { Application } from '@jongleberry/api-server'
import {
  cursor,
  json,
  requireStatementAdmin,
  requireStaff,
  text,
  uuid,
} from '../../response-helpers.mts'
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
  app.route('/api/v1/admin/overview').get(async ctx => {
    await requireStatementAdmin(ctx)
    ctx.set('Cache-Control', 'private, no-store')
    return ctx.json(await adminOverview(cursor(ctx)))
  })
  registerStatementRoute(app)
  registerProcessorRoutes(app)
  registerEligibility(app)
  app.route('/api/v1/admin/audit').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    await requireStaff(ctx, true)
    if (ctx.query.scope !== undefined && ctx.query.scope !== 'access')
      return ctx.throw(422, 'Unknown audit scope')
    return ctx.json(await decisions(cursor(ctx), ctx.query.scope === 'access'))
  })
  app.route('/api/v1/admin/grants').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    await requireStaff(ctx, true)
    return ctx.json(await grantAllocations(cursor(ctx)))
  })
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
          'replaced',
          'uncertain',
          'refunds',
          'grants',
          'review',
          'disputes',
        ].includes(state))
    ) {
      return ctx.throw(422, 'Unknown payment state')
    }
    const charity = ctx.query.charity
    if (charity !== undefined && state !== 'grants') return ctx.throw(422, 'Expected grant filter')
    return ctx.json(
      await paymentOperations(
        state,
        cursor(ctx),
        charity === undefined ? undefined : uuid(ctx, charity),
      ),
    )
  })
  registerNoticeRoute(app)
  registerReleaseRoutes(app)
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
    const { action, reference } = await json(ctx)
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
