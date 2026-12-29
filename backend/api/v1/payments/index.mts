import { uuid } from '../../response-helpers.mts'
import {
  donorStatement,
  grantReconciliation,
  reportYear,
} from '../../../services/payments/annual.mts'
import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { paymentAccounting } from '../../../services/payments/accounting.mts'
import { attachCard } from '../../../services/payments/cards.mts'
import { clientToken } from '../../../services/payments/gateway.mts'

export function registerPaymentRoutes(app: Application) {
  app.route('/api/v1/payments/annual').get(async ctx => {
    const user = await requireUser(ctx)
    const period = reportYear(ctx.query.year)
    if (!period) return ctx.throw(422, 'Invalid statement year')
    return ctx.json(await donorStatement(user.id, period))
  })
  app.route('/api/v1/payments/grants/:id').get(async ctx => {
    const id = uuid(ctx, ctx.params.id)
    const period = reportYear(ctx.query.year)
    if (!period) return ctx.throw(422, 'Invalid grant year')
    const report = await grantReconciliation(id, period)
    if (!report) return ctx.throw(404, 'Petition not found')
    return ctx.json(report)
  })
  app.route('/api/v1/payments/client-token').post(async ctx => {
    await requireUser(ctx)
    if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
    try {
      return ctx.json({ clientToken: await clientToken() })
    } catch {
      return ctx.throw(503, 'Payment sandbox unavailable')
    }
  })
  app.route('/api/v1/payments/cards').post(async ctx => {
    const user = await requireUser(ctx)
    if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
    const body = await ctx.request.json<{ nonce?: unknown }>()
    if (typeof body?.nonce !== 'string' || !body.nonce.trim() || body.nonce.length > 2048) {
      return ctx.throw(422, 'Payment method required')
    }
    try {
      return ctx.json({ cardId: await attachCard(user.id, body.nonce) })
    } catch {
      return ctx.throw(422, 'Unable to save payment method')
    }
  })
  app.route('/api/v1/payments/accounting/:id').get(async ctx => {
    const id = ctx.params.id
    if (!id || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id)) {
      return ctx.throw(404, 'Petition not found')
    }
    const accounting = await paymentAccounting(id)
    if (!accounting) return ctx.throw(404, 'Petition not found')
    return ctx.json({ accounting })
  })
}
