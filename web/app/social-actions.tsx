'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { addReply, report, setFollow } from '../lib/api/client/social'
import { words, type Locale } from './words'

type Target = { locale: Locale; postId: string; replyId?: string }

function useMutation() {
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<'failed' | 'saved' | null>(null)
  const router = useRouter()
  function submit(action: () => Promise<unknown>) {
    if (pending) return
    setStatus(null)
    startTransition(async () => {
      try {
        await action()
        startTransition(() => {
          setStatus('saved')
          router.refresh()
        })
      } catch {
        setStatus('failed')
      }
    })
  }
  return { submit, pending, status }
}

export function Follow({ id, following, locale }: { id: string; following: boolean; locale: Locale }) {
  const { pending, submit, status } = useMutation()
  const text = words[locale]
  return (
    <>
      <button type="button" className="quiet compact" data-pw="follow" disabled={pending}
        onClick={() => submit(() => setFollow(id, !following))}>
        {following ? text.unfollow : text.follow}
      </button>
      {status === 'failed' && <small role="alert">{text.failed}</small>}
    </>
  )
}

export function Report({ locale, postId, replyId }: Target) {
  const { pending, submit, status } = useMutation()
  const text = words[locale]
  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = new FormData(event.currentTarget).get('reason')
    if (typeof reason === 'string' && reason.trim()) submit(() => report(postId, reason.trim(), replyId))
  }
  if (status === 'saved') return <output>{text.sent}</output>
  return (
    <details className="report">
      <summary data-pw="report">{text.report}</summary>
      <form onSubmit={send} className="stack">
        <label>{text.reason}<textarea required data-pw="report-reason" name="reason" maxLength={500} /></label>
        <button data-pw="send-report" disabled={pending} type="submit">{text.send}</button>
        {status === 'failed' && <p role="alert">{text.failed}</p>}
      </form>
    </details>
  )
}

export function ReplyForm({ locale, postId }: Target) {
  const { pending, submit, status } = useMutation()
  const text = words[locale]
  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const body = new FormData(form).get('body')
    if (typeof body === 'string' && body.trim()) submit(async () => {
      await addReply(postId, body.trim())
      form.reset()
    })
  }
  return (
    <form className="stack" onSubmit={send}>
      <label>{text.reply}<textarea data-pw="reply-body" name="body" required maxLength={2000} disabled={pending} /></label>
      <button data-pw="reply-submit" type="submit" disabled={pending}>{text.reply}</button>
      {status === 'failed' && <p role="alert">{text.failed}</p>}
      {status === 'saved' && <output>{text.sentReply}</output>}
    </form>
  )
}
