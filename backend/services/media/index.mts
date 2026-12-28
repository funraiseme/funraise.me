import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
import { prepareCover } from './process.mts'
import type { ImageStorage } from './storage.mts'

async function editablePost(postId: string, actorId: string) {
  const { rows } = await psql.write<{ storage_key: string | null }>(sql`/* editablePostCover */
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
  const result = await psql.write(sql`/* savePostCover */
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

export async function readCover(storage: ImageStorage, postId: string) {
  // Read moderation status and the active object together on the primary.
  const { rows } = await psql.write<{ storage_key: string; preview_bytes: Buffer | null }>(sql`/* readPostCover */
    SELECT i.storage_key, i.preview_bytes FROM post_images i
    JOIN posts p ON p.id = i.post_id JOIN post_details d ON d.post_id = i.post_id
    JOIN topics t ON t.id = d.topic_id JOIN topic_review_settings s ON s.type = t.type
    WHERE i.post_id = ${postId}
      AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = i.post_id)
      AND (p.type <> 'review' OR (s.is_enabled AND (t.type <> 'person'
        OR EXISTS (SELECT 1 FROM public_figures WHERE topic_id = t.id))))
  `)
  if (!rows[0]) return null
  return storage ? storage.get(rows[0].storage_key) : rows[0].preview_bytes
}
