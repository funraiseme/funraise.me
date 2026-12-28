'use client'

import { TextButton } from '../../components/text-button'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { createTopic } from '../../lib/api/client/social'
import { href, words, type Locale } from '../words'

export function Suggest({ locale }: { locale: Locale }) {
  const text = words[locale]
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    const type = data.get('type')
    const name = data.get('name')
    if (
      (type !== 'brand' && type !== 'charity' && type !== 'person') ||
      typeof name !== 'string' ||
      !name.trim()
    ) {
      setFailed(true)
      return
    }
    setFailed(false)
    startTransition(async () => {
      try {
        const { id } = await createTopic(name.trim(), type)
        startTransition(() => router.push(href(`/topics/${id}`, locale)))
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <details className='panel'>
      <summary data-pw='topic-suggest'>{text.newTopic}</summary>
      <form
        className='stack'
        onSubmit={submit}
      >
        <p className='muted'>{text.topicHelp}</p>
        <label>
          {text.select}
          <select
            name='type'
            data-pw='topic-type'
          >
            <option value='brand'>{text.brand}</option>
            <option value='person'>{text.person}</option>
            <option value='charity'>{text.charity}</option>
          </select>
        </label>
        <label>
          {text.name}
          <input
            required
            name='name'
            data-pw='topic-name'
            maxLength={120}
          />
        </label>
        <TextButton
          type='submit'
          data-pw='topic-submit'
          busy={pending}
          label={text.newTopic}
        />
        {failed && <p role='alert'>{text.failed}</p>}
      </form>
    </details>
  )
}
