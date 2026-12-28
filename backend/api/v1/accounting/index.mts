import { cursor } from '../../response-helpers.mts'
import type { Application } from '@jongleberry/api-server'
import {
  ledgerIndex,
  publicAccounting,
  petitionAccounting,
} from '../../../services/petitions/accounting.mts'

export function registerAccountingRoutes(app: Application) {
  app.route('/api/v1/accounting').get(async ctx => {
    const [entries, accounting] = await Promise.all([ledgerIndex(cursor(ctx)), publicAccounting()])
    return ctx.json({ accounting, ...entries })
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
