import type { Application } from '@jongleberry/api-server'
import { compareStatement } from '../../../services/payments/statement.mts'
import { json, requireStatementAdmin, uuid } from '../../response-helpers.mts'

export function registerStatementRoute(app: Application) {
  app.route('/api/v1/admin/payments/statement').post(async ctx => {
    await requireStatementAdmin(ctx)
    ctx.set('Cache-Control', 'private, no-store')
    const body = await json(ctx, 3 * 1024 * 1024)
    if (Object.keys(body).some(key => !['petitionId', 'entries', 'cursor'].includes(key)))
      return ctx.throw(422, 'Invalid statement fields')
    const report = await compareStatement(uuid(ctx, body.petitionId), body.entries, body.cursor)
    if (report === 'invalid') return ctx.throw(422, 'Invalid statement entries')
    if (report === 'unknown') return ctx.throw(404, 'Unknown petition')
    if (report === 'stale' || report === 'unsupported')
      return ctx.throw(409, 'Ledger cannot be compared')
    if (!body.cursor && report.discrepancies.length)
      console.error('Payment statement discrepancies')
    return ctx.json(report)
  })
}
