import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

export const maxImageBytes = 5 * 1024 * 1024

export function imageStorage(bucket: string | undefined, client = new S3Client({})) {
  if (!bucket) throw new Error('Set FUNRAISE_IMAGE_BUCKET for private post images')
  const location = (id: string) => ({ Bucket: bucket, Key: `post-images/${id}.webp` })
  return {
    async put(id: string, image: Buffer) {
      await client.send(
        new PutObjectCommand({
          ...location(id),
          Body: image,
          ContentType: 'image/webp',
          IfNoneMatch: '*',
        }),
      )
    },
    async get(id: string) {
      const object = await client.send(new GetObjectCommand(location(id)))
      if (!object.Body || !object.ContentLength || object.ContentLength > maxImageBytes) {
        throw new Error('Invalid stored image')
      }
      return Buffer.from(await object.Body.transformToByteArray())
    },
    async remove(id: string) {
      await client.send(new DeleteObjectCommand(location(id)))
    },
  }
}

export type ImageStorage = ReturnType<typeof imageStorage> | null
