import type { Context } from '@jongleberry/api-server'
import { text, uuid } from '../../response-helpers.mts'
import type { NewPost } from '../../../services/social/publish.mts'
import type { TopicType } from '../../../services/social/topics.mts'

export function pledgeCursor(ctx: Context) {
  const value = ctx.query.cursor
  if (value === undefined) return undefined
  if (typeof value !== 'string') return ctx.throw(422, 'Invalid cursor')
  const parts = value.split('|')
  if (parts.length !== 4 || !/^\d{16}$/u.test(parts[0])) return ctx.throw(422, 'Invalid cursor')
  for (const id of parts.slice(1)) uuid(ctx, id)
  return value
}

export function topicType(ctx: Context, value: unknown): TopicType {
  if (value === 'person' || value === 'brand' || value === 'charity') return value
  return ctx.throw(422, 'Invalid topic type')
}

export function postType(ctx: Context, value: unknown): NewPost['type'] {
  if (value === 'discussion' || value === 'petition' || value === 'review') return value
  return ctx.throw(422, 'Invalid post type')
}

export function parsePost(ctx: Context, body: Record<string, unknown>): NewPost {
  const type = postType(ctx, body.type)
  const shared = {
    title: text(ctx, body.title, 180),
    body: text(ctx, body.body, 5000),
    topicId: uuid(ctx, body.topicId),
  }
  if (type === 'discussion') return { ...shared, type }
  if (type === 'review') {
    const rating = body.rating
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return ctx.throw(422, 'Invalid review rating')
    }
    return { ...shared, type, rating }
  }
  if (!Array.isArray(body.charityIds) || !body.charityIds.length || body.charityIds.length > 25) {
    return ctx.throw(422, 'Choose 1 to 25 charities')
  }
  return { ...shared, type, charityIds: body.charityIds.map(id => uuid(ctx, id)) }
}
