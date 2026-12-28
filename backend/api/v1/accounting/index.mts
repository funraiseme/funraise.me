import type { Application } from '@jongleberry/api-server'
import { publicAccounting, petitionAccounting } from '../../../services/petitions/accounting.mts'

export function registerAccountingRoutes(app: Application) {
  app.route('/api/v1/accounting').get(async ctx => ctx.json({ accounting: await publicAccounting() }))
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
