import { applyRateLimitResult } from '@vouchington/rate-limit'
import { limitSocial } from '../../guard.mts'
import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { openReports, reportContent, resolveReport } from '../../../services/social/moderation.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'

export function registerReportRoutes(app: Application) {
  app
    .route('/api/v1/reports')
    .get(async ctx => {
      const user = await requireStaff(ctx)
      return ctx.json(await openReports(user.id, cursor(ctx)))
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
  app.route('/api/v1/reports/:id').post(async ctx => {
    const user = await requireStaff(ctx)
    const { action } = await json(ctx)
    if (action !== 'hide' && action !== 'dismiss') return ctx.throw(422, 'Invalid action')
    const ok = await resolveReport(user.id, uuid(ctx, ctx.params.id), action)
    if (!ok) return ctx.throw(404, 'Open report not found')
    return ctx.json({ ok })
  })
}
