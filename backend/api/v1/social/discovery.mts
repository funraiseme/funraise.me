import type { Application, Context } from '@jongleberry/api-server'
import {
  discoverTopics,
  discoverPosts,
  publicReplies,
} from '../../../services/social/discovery.mts'
import { creatorResults } from '../../../services/social/creator.mts'
import { users } from '../../../services/social/follows.mts'
import { cursor, text, uuid } from '../../response-helpers.mts'
import { optionalViewerId } from '../../auth.mts'
import { topicType } from './validation.mts'

function location(ctx: Context, trending: boolean) {
  const value = ctx.query.cursor
  if (!trending || value === undefined) return { cursor: cursor(ctx) }
  if (typeof value !== 'string') return ctx.throw(422, 'Invalid rank')
  const parts = value.split('|')
  if (parts.length !== 2 || !/^\d{1,9}$/u.test(parts[0])) return ctx.throw(422, 'Invalid rank')
  return { cursor: uuid(ctx, parts[1]), score: Number(parts[0]) }
}

export function registerDiscovery(app: Application) {
  app.route('/api/v1/users/:id').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const author = uuid(ctx, ctx.params.id)
    const view = ctx.query.view ?? 'petition'
    if (view !== 'petition' && view !== 'discussion' && view !== 'replies')
      return ctx.throw(422, 'Invalid view')
    const after = cursor(ctx)
    const charityCursor =
      ctx.query.charityCursor === undefined ? undefined : uuid(ctx, ctx.query.charityCursor)
    const [profile] = (await users(await optionalViewerId(ctx), undefined, author)).users
    if (!profile) return ctx.throw(404, 'Member unavailable')
    const [results, creator] = await Promise.all([
      view === 'replies'
        ? publicReplies(author, after)
        : discoverPosts(view, { author, cursor: after }),
      view === 'petition' ? creatorResults(author, charityCursor) : undefined,
    ])
    return ctx.json({ profile, creator, ...results })
  })
  app.route('/api/v1/discovery').get(async ctx => {
    ctx.set('Cache-Control', 'no-store')
    const { kind, sort } = ctx.query
    if (sort !== undefined && sort !== 'newest' && sort !== 'trending')
      return ctx.throw(422, 'Invalid order')
    const trending = sort === 'trending'
    const filter = {
      q: ctx.query.q === undefined ? undefined : text(ctx, ctx.query.q, 100),
      ...location(ctx, trending),
      category: ctx.query.category === undefined ? undefined : topicType(ctx, ctx.query.category),
      trending,
      id: ctx.query.id === undefined ? undefined : uuid(ctx, ctx.query.id),
    }
    if (filter.q?.includes('\0')) return ctx.throw(422, 'Invalid query')
    if (kind === 'topic' || kind === 'charity') {
      if (trending) return ctx.throw(422, 'Posts only')
      return ctx.json(await discoverTopics(kind === 'charity', filter))
    }
    if (kind === 'discussion' || kind === 'petition' || (kind === 'post' && filter.id))
      return ctx.json(await discoverPosts(kind, filter))
    return ctx.throw(422, 'Invalid category')
  })
}
