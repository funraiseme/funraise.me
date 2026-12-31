import { statementHistory } from '../../../services/payments/statement-history.mts'
import {
  currentMonth,
  monthlyAccounting,
  monthlyCharities,
} from '../../../services/payments/monthly.mts'
import { charityAccounting } from '../../../services/petitions/charity-accounting.mts'
import { cursor, uuid } from '../../response-helpers.mts'
import type { Application } from '@jongleberry/api-server'
import { ledgerIndex, petitionAccounting } from '../../../services/petitions/accounting.mts'

export function registerAccountingRoutes(app: Application) {
  app.route('/api/v1/accounting').get(async ctx => {
    const entries = await ledgerIndex(cursor(ctx))
    return ctx.json({ currentMonth: currentMonth(), ...entries })
  })
  app.route('/api/v1/accounting/months/:month/charities').get(async ctx => {
    const report = await monthlyCharities(ctx.params.month ?? '', cursor(ctx))
    if (!report) return ctx.throw(422, 'Expected a current or past month in YYYY-MM format')
    return ctx.json(report)
  })
  app.route('/api/v1/accounting/months/:month').get(async ctx => {
    const report = await monthlyAccounting(ctx.params.month ?? '')
    if (!report) return ctx.throw(422, 'Expected a current or past month in YYYY-MM format')
    return ctx.json(report)
  })
  app.route('/api/v1/accounting/charities/:id').get(async ctx => {
    const charityId = uuid(ctx, ctx.params.id)
    const active = ctx.query.active
    if (active !== undefined && active !== 'true') return ctx.throw(422, 'Invalid active filter')
    const report = await charityAccounting(charityId, cursor(ctx), active === 'true')
    if (!report) return ctx.throw(404, 'Charity not found')
    return ctx.json(report)
  })
  app.route('/api/v1/accounting/:id/history').get(async ctx => {
    const result = await statementHistory(uuid(ctx, ctx.params.id), cursor(ctx))
    if (!result) return ctx.throw(404, 'Petition not found')
    return ctx.json(result)
  })
  app.route('/api/v1/accounting/:id').get(async ctx => {
    const id = ctx.params.id
    if (!id || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id)) {
      return ctx.throw(404, 'Petition not found')
    }
    const accounting = await petitionAccounting(id)
    if (!accounting) return ctx.throw(404, 'Petition not found')
    return ctx.json({ accounting })
  })
}
