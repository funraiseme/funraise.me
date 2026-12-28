import { inspectImage, transformImage } from '@vouchington/image-resize'
import { maxImageBytes } from './storage.mts'

const maxInputPixels = 16_000_000

function recognizedHeader(bytes: Buffer, type: string) {
  if (type === 'image/png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  if (type === 'image/jpeg') return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
  return (
    type === 'image/webp' &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
}

export async function prepareCover(bytes: Buffer, contentType: string) {
  if (bytes.length > maxImageBytes || !recognizedHeader(bytes, contentType)) return null
  try {
    const metadata = await inspectImage(bytes, { maxInputPixels })
    if (
      !metadata.width ||
      !metadata.height ||
      `image/${metadata.format}` !== contentType ||
      metadata.width * metadata.height > maxInputPixels
    )
      return null
    const image = await transformImage(bytes, {
      width: 1440,
      height: 1440,
      format: 'webp',
      quality: 82,
      maxInputPixels,
    })
    return image.byteLength <= maxImageBytes ? image : null
  } catch {
    return null
  }
}
