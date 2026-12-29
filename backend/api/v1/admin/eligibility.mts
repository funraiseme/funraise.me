import type { Application } from '@jongleberry/api-server'
import { eligibility, reverify } from '../../../services/admin/eligibility.mts'
import { cursor, json, requireStaff, uuid } from '../../response-helpers.mts'

export function registerEligibility(app: Application) {
  app.route('/api/v1/admin/eligibility').get(async ctx => {
    await requireStaff(ctx, true)
    ctx.set('Cache-Control', 'private, no-store')
    return ctx.json(await eligibility(cursor(ctx), ctx.query.due === 'true'))
  })
  app.route('/api/v1/admin/eligibility/:id').post(async ctx => {
    const actor = await requireStaff(ctx, true)
    const id = uuid(ctx, ctx.params.id)
    const { revision, confirmed } = await json(ctx)
    if (confirmed !== 'yes' || typeof revision !== 'string' || !/^\d{1,18}$/u.test(revision))
      return ctx.throw(422, 'Confirm current eligibility')
    if (!(await reverify(actor.id, id, revision))) return ctx.throw(409, 'Review unavailable')
    return ctx.json({ verified: true })
  })
}
