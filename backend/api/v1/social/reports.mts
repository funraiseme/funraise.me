import { applyRateLimitResult } from '@vouchington/rate-limit'
import { limitSocial } from '../../guard.mts'
import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import {
  dismissReports,
  openReports,
  reportContent,
  resolveReport,
} from '../../../services/social/moderation.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'

export function registerReportRoutes(app: Application) {
  app
    .route('/api/v1/reports')
    .get(async ctx => {
      const user = await requireStaff(ctx)
      ctx.set('Cache-Control', 'private, no-store')
      const postId = ctx.query.postId === undefined ? undefined : uuid(ctx, ctx.query.postId)
      return ctx.json(await openReports(user.id, cursor(ctx), ctx.query.history === 'true', postId))
    })
    .post(async ctx => {
      const user = await requireUser(ctx)
      applyRateLimitResult(ctx, await limitSocial('report', user.id))
      const body = await json(ctx)
      const replyId = body.replyId == null ? null : uuid(ctx, body.replyId)
      const report = await reportContent(
        user.id,
        uuid(ctx, body.postId),
        replyId,
        text(ctx, body.reason, 500),
      )
      if (!report) return ctx.throw(404, 'Reported content not found')
      if (!('duplicate' in report)) ctx.setStatus(201)
      return ctx.json(report)
    })
  app.route('/api/v1/reports/bulk/dismiss').post(async ctx => {
    const user = await requireStaff(ctx)
    const { ids } = await json(ctx)
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 30)
      return ctx.throw(422, 'Select up to 30 reports')
    const selected = ids.map((id: unknown) => uuid(ctx, id))
    if (new Set(selected).size !== selected.length) return ctx.throw(422, 'Duplicate reports')
    if (!(await dismissReports(user.id, selected))) return ctx.throw(409, 'Open reports changed')
    return ctx.json({ dismissed: selected.length })
  })
  app.route('/api/v1/reports/:id').post(async ctx => {
    const user = await requireStaff(ctx)
    const { action } = await json(ctx)
    if (action !== 'hide' && action !== 'dismiss') return ctx.throw(422, 'Invalid action')
    const ok = await resolveReport(user.id, uuid(ctx, ctx.params.id), action)
    if (!ok) return ctx.throw(404, 'Open report not found')
    return ctx.json({ ok })
  })
}
