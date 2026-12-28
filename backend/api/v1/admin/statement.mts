import type { Application } from '@jongleberry/api-server'
import { compareStatement } from '../../../services/payments/statement.mts'
import { json, requireStaff, uuid } from '../../response-helpers.mts'

export function registerStatementRoute(app: Application) {
  app.route('/api/v1/admin/payments/statement').post(async ctx => {
    await requireStaff(ctx, true)
    ctx.set('Cache-Control', 'private, no-store')
    const body = await json(ctx)
    if (Object.keys(body).length !== 2) return ctx.throw(422, 'Invalid statement fields')
    const report = await compareStatement(uuid(ctx, body.petitionId), body.entries)
    if (report === 'invalid') return ctx.throw(422, 'Invalid statement entries')
    if (report === 'unknown') return ctx.throw(404, 'Unknown petition')
    if (report === 'oversized' || report === 'unsupported')
      return ctx.throw(409, 'Ledger cannot be compared')
    return ctx.json(report)
  })
}
