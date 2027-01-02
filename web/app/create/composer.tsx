'use client'

import { postInput, publishFailure } from './post-input'
import { PublishFeedback, type PublishError } from './publish-feedback'
import { Beneficiaries } from './beneficiaries'
import { Button } from '../../components/ui/button'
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
  const [error, setError] = useState<PublishError>()
  const [match, setMatch] = useState('')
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
    setMatch('')
    const input = postInput(new FormData(event.currentTarget), type, topic.id)
    if (typeof input === 'string') {
      setError(input)
      return
    }
    setError(undefined)
    startTransition(async () => {
      try {
        const { id, duplicate } = await publishPost(input)
        if (duplicate) setMatch(id)
        else startTransition(() => router.push(href(`/posts/${id}`, locale)))
      } catch (err) {
        setError(publishFailure(err))
      }
    })
  }
  return (
    <form
      onSubmit={submit}
      onChange={() => {
        setMatch('')
        if (error === 'charities' || error === 'deadline' || error === 'failed') setError(undefined)
      }}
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
          <Button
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
        <Button
          type='submit'
          disabled={blocked}
          label={text.publish}
        />
        <PublishFeedback
          match={match}
          locale={locale}
          error={error ?? (targets.failed || verified.failed ? 'failed' : undefined)}
        />
      </fieldset>
    </form>
  )
}
