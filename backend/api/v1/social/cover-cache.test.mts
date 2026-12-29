import { expect, test } from 'bun:test'
import { cacheValkeyClient } from 'valkyries'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { readCover, saveCover } from '../../../services/media/index.mts'
import { socialFixture } from './social-fixture.mts'

const { actors, call, topic } = socialFixture()
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

async function coverFixture() {
  const topicId = await topic('brand', 'Cover test')
  const { id } = await call(
    '/posts',
    1,
    { type: 'discussion', topicId, title: 'Example', body: 'Cover' },
    201,
  )
  const images = new Map<string, Buffer>()
  const reads: string[] = []
  const storage = {
    async put(key: string, value: Buffer) {
      images.set(key, value)
    },
    async get(key: string) {
      reads.push(key)
      const bytes = images.get(key)
      if (!bytes) throw new Error('Object unavailable')
      return Buffer.from(bytes)
    },
    async remove(key: string) {
      images.delete(key)
    },
  }
  const upload = () => saveCover(storage, actors[1].id, id, png, 'image/png')
  expect(await upload()).toBe('saved')
  return { id, storage, reads, upload }
}

test('a warm image cache honors replacement and moderation on the next read', async () => {
  const { id, storage, reads, upload } = await coverFixture()
  const key = (index: number) => `funraise:cover:v1:${reads[index]}`
  try {
    const first = await readCover(storage, id)
    expect(first?.toString('ascii', 8, 12)).toBe('WEBP')
    expect(await readCover(storage, id)).toEqual(first)
    expect(reads).toHaveLength(1)
    const ttl = await cacheValkeyClient.ttl(key(0))
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(300)
    expect(await upload()).toBe('saved')
    expect(await readCover(storage, id)).toEqual(first)
    expect(reads).toHaveLength(2)
    expect(reads[1]).not.toBe(reads[0])
    const report = await call('/reports', 2, { postId: id, reason: 'Cover' }, 201)
    await call(`/reports/${report.id}`, 0, { action: 'hide' })
    expect(await readCover(storage, id)).toBeNull()
    expect(reads).toHaveLength(2)
  } finally {
    if (reads.length) await cacheValkeyClient.unlink(reads.map((_, index) => key(index)))
  }
})

const unavailable = async () => {
  throw new Error('Cache unavailable')
}

test('image reads fall back to object storage when cache reads or writes fail', async () => {
  const { id, storage, reads } = await coverFixture()
  const first = await readCover(storage, id, { get: unavailable, set: unavailable })
  expect(first?.toString('ascii', 8, 12)).toBe('WEBP')
  expect(await readCover(storage, id, { get: async () => null, set: unavailable })).toEqual(first)
  expect(reads).toHaveLength(2)
})

test('an oversized object bypasses Valkey and a truncated object cannot poison it', async () => {
  const { id, storage } = await coverFixture()
  const bytes = Buffer.alloc(128 * 1024 + 1)
  let attempts = 0
  const cache = {
    async get() {
      attempts++
      return null
    },
    async set() {
      attempts++
      return null
    },
  }
  const remote = { ...storage, get: async () => bytes }
  await expect(readCover(remote, id, cache)).rejects.toThrow('Stored cover size mismatch')
  expect(attempts).toBe(1)
  await psql.write(sql`/* oversizedTestCover */
    UPDATE post_images SET size_bytes = ${bytes.length} WHERE post_id = ${id}
  `)
  expect(await readCover(remote, id, cache)).toBe(bytes)
  expect(attempts).toBe(1)
})
