import { Decoder, TimeUnit } from '@valkey/valkey-glide'
import { cacheValkeyClient } from 'valkyries'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { prepareCover } from './process.mts'
import type { ImageStorage } from './storage.mts'

async function editablePost(postId: string, actorId: string) {
  const { rows } = await write<{ storage_key: string | null }>(sql`/* editablePostCover */
    SELECT i.storage_key FROM posts p
    JOIN post_details d ON d.post_id = p.id
    LEFT JOIN post_images i ON i.post_id = p.id
    JOIN users u ON u.id = ${actorId}
    WHERE p.id = ${postId} AND (u.id = p.author_user_id OR u.role = 'admin')
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = u.id)
  `)
  return rows[0]
}

export async function saveCover(
  storage: ImageStorage,
  actorId: string,
  postId: string,
  input: Buffer,
  type: string,
) {
  const current = await editablePost(postId, actorId)
  if (!current) return 'forbidden'
  const image = await prepareCover(input, type)
  if (!image) return 'invalid'
  const key = Bun.randomUUIDv7()
  if (storage) await storage.put(key, image)
  // Guard the replacement against concurrent edits and permission changes during processing.
  const result = await write(sql`/* savePostCover */
    INSERT INTO post_images (post_id, storage_key, uploaded_by_id, size_bytes, preview_bytes)
    SELECT p.id, ${key}, u.id, ${image.length}, ${storage ? null : image}
    FROM posts p JOIN users u ON u.id = ${actorId}
    WHERE p.id = ${postId} AND (u.id = p.author_user_id OR u.role = 'admin')
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = u.id)
    ON CONFLICT (post_id) DO UPDATE SET storage_key = EXCLUDED.storage_key,
      uploaded_by_id = EXCLUDED.uploaded_by_id, size_bytes = EXCLUDED.size_bytes,
      preview_bytes = EXCLUDED.preview_bytes, uploaded_at = now()
    WHERE post_images.storage_key = ${current.storage_key}
  `)
  if (!result.rowCount) {
    if (storage) await storage.remove(key)
    return 'conflict'
  }
  if (storage && current.storage_key) await storage.remove(current.storage_key)
  return 'saved'
}

type ImageCache = Pick<typeof cacheValkeyClient, 'get' | 'set'>
const maxCacheBytes = 128 * 1024

export async function readCover(
  storage: ImageStorage,
  postId: string,
  cache: ImageCache = cacheValkeyClient,
) {
  // Read moderation status and the active object together on the primary.
  const { rows } = await write<{
    storage_key: string
    preview_bytes: Buffer | null
    size_bytes: number
  }>(sql`/* readPostCover */
    SELECT i.storage_key, i.preview_bytes, i.size_bytes FROM post_images i
    JOIN posts p ON p.id = i.post_id JOIN post_details d ON d.post_id = i.post_id
    JOIN topics t ON t.id = d.topic_id JOIN topic_review_settings s ON s.type = t.type
    WHERE i.post_id = ${postId}
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = i.post_id)
      AND (p.type <> 'review' OR (s.is_enabled AND (t.type <> 'person'
        OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
  `)
  const current = rows[0]
  if (!current) return null
  if (!storage) return current.preview_bytes
  if (current.size_bytes > maxCacheBytes) return storage.get(current.storage_key)

  // Every replacement receives a new immutable object ID. Never cache a post's
  // visibility or its current object ID, including when Valkey is unavailable.
  const key = `funraise:cover:v1:${current.storage_key}`
  try {
    const bytes = await cache.get(key, { decoder: Decoder.Bytes })
    if (Buffer.isBuffer(bytes) && bytes.length === current.size_bytes) return bytes
  } catch {
    return storage.get(current.storage_key)
  }
  const image = await storage.get(current.storage_key)
  if (image.length !== current.size_bytes) throw new Error('Stored cover size mismatch')
  try {
    await cache.set(key, image, { expiry: { type: TimeUnit.Seconds, count: 300 } })
  } catch {
    // A failed cache fill must not prevent serving the verified S3 response.
  }
  return image
}
