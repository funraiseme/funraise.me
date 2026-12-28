'use client'

import { TextButton } from '../../components/text-button'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useState, type SubmitEvent } from 'react'
import { uploadPostImage } from '../../lib/api/client/media'
import type { Locale } from '../words'

type Props = { postId: string; canEdit: boolean; hasImage: boolean; locale: Locale }
const labels = {
  en: {
    alt: 'Post cover',
    add: 'Add a cover image',
    edit: 'Replace cover image',
    save: 'Upload',
    hint: 'JPEG, PNG or WebP · 5 MB maximum',
    error: 'Unable to upload. Check the image and try again.',
    saved: 'Cover image saved.',
  },
  es: {
    alt: 'Portada de la publicación',
    add: 'Añadir portada',
    edit: 'Cambiar portada',
    save: 'Subir',
    hint: 'JPEG, PNG o WebP · máximo 5 MB',
    error: 'No se pudo subir. Revisa la imagen e inténtalo de nuevo.',
    saved: 'Portada guardada.',
  },
}

export function PostImage({ postId, canEdit, hasImage, locale }: Props) {
  const router = useRouter()
  const [percent, setPercent] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)
  const text = labels[locale]

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const image = new FormData(form).get('image')
    if (percent !== null) return
    if (!(image instanceof File) || !image.size || image.size > 5 * 1024 * 1024) {
      setFailed(true)
      return
    }
    setFailed(false)
    setPercent(0)
    try {
      await uploadPostImage(postId, image, setPercent)
      form.reset()
      setVersion(previous => previous + 1)
      router.refresh()
    } catch {
      setFailed(true)
    } finally {
      setPercent(null)
    }
  }

  return (
    <>
      {(hasImage || version > 0) && (
        <Image
          data-pw='post-image'
          unoptimized
          src={`/api/v1/posts/${encodeURIComponent(postId)}/image?v=${version}`}
          alt={text.alt}
          width={1440}
          height={960}
          style={{ width: '100%', height: 'auto', display: 'block' }}
        />
      )}
      {canEdit && (
        <details className='content'>
          <summary data-pw='image-open'>{hasImage ? text.edit : text.add}</summary>
          <form
            className='stack'
            onSubmit={submit}
          >
            <label>
              {text.hint}
              <input
                required
                data-pw='image-upload'
                type='file'
                name='image'
                accept='image/png,image/jpeg,image/webp'
                disabled={percent !== null}
              />
            </label>
            <TextButton
              data-pw='image-submit'
              type='submit'
              disabled={percent !== null}
              label={text.save}
            />
            {percent !== null && (
              <progress
                max={100}
                value={percent}
                aria-label={text.save}
              />
            )}
            {failed && <p role='alert'>{text.error}</p>}
            {!failed && percent === null && version > 0 && <output>{text.saved}</output>}
          </form>
        </details>
      )}
    </>
  )
}
