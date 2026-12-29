import { applyRateLimitResult } from '@vouchington/rate-limit'
import { limitSocial } from '../../guard.mts'
import { registerDiscovery } from './discovery.mts'
import { preferences, setPreferences } from '../../../services/notifications/preferences.mts'
import { pledgeUpdates } from '../../../services/notifications/pledge-updates.mts'
import { inbox, markRead } from '../../../services/notifications/index.mts'
import type { Application } from '@jongleberry/api-server'
import { optionalUser, optionalViewerId, requireUser } from '../../auth.mts'
import { listPosts, postThread } from '../../../services/social/feed.mts'
import { followedPledges, followUser, users } from '../../../services/social/follows.mts'
import { publishPost, replyToPost } from '../../../services/social/publish.mts'
import { cursor, json, text, uuid } from '../../response-helpers.mts'
import { parsePost, pledgeCursor, postType } from './validation.mts'
import { registerTopicRoutes } from './topics.mts'
import { registerReportRoutes } from './reports.mts'

export function registerSocialRoutes(app: Application) {
  registerDiscovery(app)
  registerTopicRoutes(app)
  registerReportRoutes(app)
  app.route('/api/v1/notifications').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const user = await requireUser(ctx)
    const activity = pledgeCursor(ctx, 'activity')
    const [messages, settings, updates] = await Promise.all([
      inbox(user.id, cursor(ctx)),
      preferences(user.id),
      pledgeUpdates(user.id, activity),
    ])
    return ctx.json({ ...messages, ...updates, preferences: settings })
  })
  app.route('/api/v1/notifications/preferences').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const user = await requireUser(ctx)
    const body = await json(ctx)
    const { reminders, expirations } = body
    if (
      Object.keys(body).length !== 2 ||
      typeof reminders !== 'boolean' ||
      typeof expirations !== 'boolean'
    )
      return ctx.throw(422, 'Invalid preferences')
    await setPreferences(user.id, { reminders, expirations })
    return ctx.json({ reminders, expirations })
  })
  app.route('/api/v1/notifications/:id/read').post(async ctx => {
    const user = await requireUser(ctx)
    if (!(await markRead(user.id, uuid(ctx, ctx.params.id))))
      return ctx.throw(404, 'Notification unavailable')
    return ctx.json({ read: true })
  })
  app
    .route('/api/v1/posts')
    .get(async ctx => {
      const following = ctx.query.following === 'true'
      const viewerId = following ? (await requireUser(ctx)).id : await optionalViewerId(ctx)
      const type = postType(ctx, ctx.query.type)
      return ctx.json(
        await listPosts(viewerId, {
          type,
          following,
          cursor: cursor(ctx),
          topicId: ctx.query.topicId === undefined ? undefined : uuid(ctx, ctx.query.topicId),
        }),
      )
    })
    .post(async ctx => {
      const user = await requireUser(ctx)
      const input = parsePost(ctx, await json(ctx))
      applyRateLimitResult(ctx, await limitSocial('publish', user.id))
      const result = await publishPost(user.id, input)
      if (!result) return ctx.throw(422, 'Post unavailable')
      if (!('duplicate' in result)) ctx.setStatus(201)
      return ctx.json(result)
    })
  app.route('/api/v1/posts/:id').get(async ctx => {
    const viewerId = await optionalViewerId(ctx)
    const result = await postThread(viewerId, uuid(ctx, ctx.params.id), cursor(ctx))
    if (!result) return ctx.throw(404, 'Post not found')
    return ctx.json(result)
  })
  app.route('/api/v1/posts/:id/replies').post(async ctx => {
    const user = await requireUser(ctx)
    applyRateLimitResult(ctx, await limitSocial('reply', user.id))
    const postId = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    const result = await replyToPost(user.id, postId, text(ctx, body.body, 2000))
    if (!result) return ctx.throw(404, 'Post not found')
    ctx.setStatus(201)
    return ctx.json(result)
  })
  app.route('/api/v1/users').get(async ctx => {
    const viewer = await optionalUser(ctx)
    return ctx.json(await users(viewer?.id ?? null, cursor(ctx)))
  })
  app.route('/api/v1/users/:id/follow').post(async ctx => {
    const user = await requireUser(ctx)
    const { following } = await json(ctx)
    if (typeof following !== 'boolean') return ctx.throw(422, 'Invalid follow setting')
    const result = await followUser(user.id, uuid(ctx, ctx.params.id), following)
    if (!result) return ctx.throw(422, 'Cannot follow this user')
    return ctx.json(result)
  })
  app.route('/api/v1/following/pledges').get(async ctx => {
    const viewer = await requireUser(ctx)
    return ctx.json(await followedPledges(viewer.id, pledgeCursor(ctx)))
  })
}
