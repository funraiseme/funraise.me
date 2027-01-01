import type { Application } from '@jongleberry/api-server'
import {
  processorHealth,
  resolveProcessorIssue,
} from '../../../services/payments/processor-health.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'

export function registerProcessorRoutes(app: Application) {
  app.route('/api/v1/admin/processor').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    await requireStaff(ctx, true)
    if (ctx.query.state !== undefined && ctx.query.state !== 'resolved')
      return ctx.throw(422, 'Unknown discrepancy state')
    return ctx.json(await processorHealth(cursor(ctx), ctx.query.state === 'resolved'))
  })
  app.route('/api/v1/admin/processor/:id/resolutions').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const actor = await requireStaff(ctx, true)
    const id = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    if (Object.keys(body).some(key => key !== 'note')) return ctx.throw(422, 'Unexpected field')
    const note = text(ctx, body.note, 500)
    if (!(await resolveProcessorIssue(actor.id, id, note)))
      return ctx.throw(409, 'Discrepancy unavailable')
    return ctx.json({ ok: true })
  })
}
