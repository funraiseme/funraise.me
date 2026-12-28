import { expect, test } from 'bun:test'
import { S3Client } from '@aws-sdk/client-s3'
import { imageStorage } from './storage.mts'

test('the S3 adapter puts, reads and retires private object keys against a local HTTP endpoint', async () => {
  let stored: ArrayBuffer | undefined
  const requests: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      requests.push(`${request.method} ${new URL(request.url).pathname}`)
      if (request.method === 'PUT') {
        stored = await request.arrayBuffer()
        return new Response(null, { status: 200 })
      }
      if (request.method === 'GET') return new Response(stored)
      return new Response(null, { status: 204 })
    },
  })
  const client = new S3Client({
    region: 'us-east-1',
    endpoint: server.url.toString(),
    forcePathStyle: true,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  })
  try {
    expect(() => imageStorage(undefined, client)).toThrow()
    const storage = imageStorage('local-bucket', client)
    const id = Bun.randomUUIDv7()
    const path = `/local-bucket/post-images/${id}.webp`
    const bytes = Buffer.from('image')
    await storage.put(id, bytes)
    expect(await storage.get(id)).toEqual(bytes)
    await storage.remove(id)
    expect(requests).toEqual([`PUT ${path}`, `GET ${path}`, `DELETE ${path}`])
  } finally {
    client.destroy()
    await server.stop(true)
  }
})
