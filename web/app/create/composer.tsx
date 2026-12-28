'use client'

import { Beneficiaries } from './beneficiaries'
import { TextButton } from '../../components/text-button'
import { DeadlineInput } from '../components/deadline'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { publishPost } from '../../lib/api/client/social'
import type { PostType, Topic } from '../../lib/api/server/social'
import { href, words, type Locale } from '../words'
import { useChoices, type Choices } from './use-choices'

type Props = {
  subjects: Choices
  charities: Choices
  selected: Topic | null
  locale: Locale
  initialType: PostType
}

export function Composer({ locale, initialType, subjects, charities, selected }: Props) {
  const router = useRouter()
  const text = words[locale]
  const [type, setType] = useState<PostType>(initialType)
  const [subject, setSubject] = useState(selected?.id ?? '')
  const [pending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)
  const targets = useChoices(subjects, false)
  const verified = useChoices(charities, true)
  const options = selected
    ? [selected, ...targets.options.topics.filter(item => item.id !== selected.id)]
    : targets.options.topics
  const topic = options.find(item => item.id === subject)
  const blocked = type === 'review' && !topic?.reviewable
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || blocked || !topic) return
    const form = new FormData(event.currentTarget)
    const title = form.get('title')
    const body = form.get('body')
    const deadline = form.get('expiresAt')
    const expiresAt =
      typeof deadline === 'string' && deadline ? new Date(`${deadline}Z`) : undefined
    if (expiresAt && !(expiresAt.getTime() > Date.now())) {
      setFailed(true)
      return
    }
    const ids = form.getAll('charity').filter(value => typeof value === 'string')
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      typeof body !== 'string' ||
      !body.trim() ||
      (type === 'petition' && (ids.length < 1 || ids.length > 25))
    ) {
      setFailed(true)
      return
    }
    setFailed(false)
    startTransition(async () => {
      try {
        const { id } = await publishPost({
          title: title.trim(),
          body: body.trim(),
          type,
          topicId: topic.id,
          expiresAt: expiresAt?.toISOString(),
          charityIds: type === 'petition' ? ids : undefined,
          rating: type === 'review' ? Number(form.get('rating')) : undefined,
        })
        startTransition(() => router.push(href(`/posts/${id}`, locale)))
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <form
      onSubmit={submit}
      className='panel'
    >
      <fieldset
        className='stack'
        disabled={pending}
      >
        <label>
          {text.select}
          <select
            data-pw='post-type'
            value={type}
            onChange={event => {
              const value = event.target.value
              if (value === 'petition' || value === 'discussion' || value === 'review')
                setType(value)
            }}
          >
            <option value='petition'>{text.petition}</option>
            <option value='discussion'>{text.discussion}</option>
            <option value='review'>{text.review}</option>
          </select>
        </label>
        <label>
          {text.topic}
          <select
            data-pw='post-target'
            required
            value={subject}
            onChange={event => setSubject(event.target.value)}
          >
            <option value=''>{text.choose}</option>
            {options.map(item => (
              <option
                key={item.id}
                value={item.id}
                disabled={type === 'review' && !item.reviewable}
              >
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {targets.options.nextCursor && (
          <TextButton
            className='quiet'
            data-pw='more-targets'
            busy={targets.loading}
            type='button'
            onClick={targets.handleMore}
            label={text.more}
          />
        )}
        {type === 'review' && (
          <label>
            {text.rating}
            <select
              required
              name='rating'
              data-pw='rating'
              defaultValue=''
            >
              <option value=''>—</option>
              {[1, 2, 3, 4, 5].map(score => (
                <option
                  key={score}
                  value={score}
                >
                  {score} / 5
                </option>
              ))}
            </select>
          </label>
        )}
        {blocked && <p className='muted'>{text.noReviews}</p>}
        <label>
          {text.title}
          <input
            required
            name='title'
            data-pw='post-name'
            maxLength={180}
          />
        </label>
        <label>
          {type === 'petition' ? text.proof : text.body}
          <textarea
            required
            data-pw='post-body'
            name='body'
            maxLength={5000}
            rows={5}
          />
        </label>
        {type === 'petition' && <DeadlineInput locale={locale} />}
        {type === 'petition' && (
          <Beneficiaries
            verified={verified}
            locale={locale}
          />
        )}
        <TextButton
          type='submit'
          disabled={blocked}
          label={text.publish}
        />
        {(failed || targets.failed || verified.failed) && <p role='alert'>{text.failed}</p>}
      </fieldset>
    </form>
  )
}
