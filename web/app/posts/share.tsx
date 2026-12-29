'use client'
import { useState } from 'react'
import { Button } from '../../components/ui/button'
import { href, type Locale } from '../words'

export function Share({ id, title, locale }: { id: string; title: string; locale: Locale }) {
  const es = locale === 'es'
  const [result, setResult] = useState('')
  async function send(native: boolean) {
    const url = new URL(href(`/posts/${id}`, locale), window.location.origin).href
    setResult('')
    try {
      if (native && navigator.share) await navigator.share({ url, title })
      else {
        await navigator.clipboard.writeText(url)
        setResult(es ? 'Enlace copiado' : 'Link copied')
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setResult(url)
    }
  }
  return (
    <div className='row'>
      <Button
        type='button'
        data-pw='share-petition'
        label={es ? 'Compartir petición' : 'Share petition'}
        onClick={() => send(true)}
      />
      <Button
        type='button'
        variant='outline'
        data-pw='copy-petition'
        label={es ? 'Copiar enlace' : 'Copy link'}
        onClick={() => send(false)}
      />
      <output className='prose'>{result}</output>
    </div>
  )
}
