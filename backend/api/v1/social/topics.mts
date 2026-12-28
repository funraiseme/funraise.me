import type { Application } from '@jongleberry/api-server'
import { registerCharityRoutes } from './charities.mts'
import { applicationStatus } from '../../../services/social/charities.mts'
import { optionalUser, requireUser } from '../../auth.mts'
import {
  createTopic,
  reviewSettings,
  setReviewSetting,
  setTopicStatus,
  topics,
} from '../../../services/social/topics.mts'
import { cursor, json, requireStaff, text, uuid } from '../../response-helpers.mts'
import { topicType } from './validation.mts'

export function registerTopicRoutes(app: Application) {
  registerCharityRoutes(app)
  app
    .route('/api/v1/topics')
    .get(async ctx => {
      ctx.set('Cache-Control', 'no-store')
      return ctx.json(
        await topics({
          cursor: cursor(ctx),
          type: ctx.query.type === undefined ? undefined : topicType(ctx, ctx.query.type),
          verified: ctx.query.verified === 'true',
        }),
      )
    })
    .post(async ctx => {
      await requireUser(ctx)
      const body = await json(ctx)
      const type = topicType(ctx, body.type)
      const topic = await createTopic(type, text(ctx, body.name, 120))
      ctx.setStatus(201)
      return ctx.json(topic)
    })
  app
    .route('/api/v1/topics/:id')
    .get(async ctx => {
      ctx.set('Cache-Control', 'no-store')
      const result = await topics({ id: uuid(ctx, ctx.params.id) })
      if (!result.topics.length) return ctx.throw(404, 'Topic not found')
      const topic = result.topics[0]
      const application =
        topic.type === 'charity'
          ? await applicationStatus(topic.id, (await optionalUser(ctx))?.id ?? null)
          : undefined
      return ctx.json({ topic: { ...topic, application } })
    })
    .post(async ctx => {
      const user = await requireStaff(ctx, true)
      const body = await json(ctx)
      const field = body.verified === undefined ? 'publicFigure' : 'verified'
      if (typeof body[field] !== 'boolean' || Object.keys(body).length !== 1)
        return ctx.throw(422, 'Invalid status')
      const ok = await setTopicStatus(user.id, uuid(ctx, ctx.params.id), field, body[field])
      if (!ok) return ctx.throw(422, 'Status change unavailable')
      return ctx.json({ ok })
    })
  app
    .route('/api/v1/review-settings')
    .get(async ctx => {
      ctx.set('Cache-Control', 'no-store')
      return ctx.json(await reviewSettings())
    })
    .post(async ctx => {
      const user = await requireStaff(ctx, true)
      const body = await json(ctx)
      if (typeof body.enabled !== 'boolean') return ctx.throw(422, 'Invalid setting')
      const ok = await setReviewSetting(user.id, topicType(ctx, body.type), body.enabled)
      if (!ok) return ctx.throw(403, 'Forbidden')
      return ctx.json({ ok })
    })
}
