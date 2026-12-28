'use client'

import { useEffect } from 'react'
import { words, type Locale } from '../words'
import { useRouter } from 'next/navigation'

type Props = { expiresAt: string | null; expired: boolean; completed: boolean; es: boolean }

export function Deadline({ expiresAt, expired, completed, es }: Props) {
  const router = useRouter()
  useEffect(() => {
    if (!expiresAt || expired || completed) return undefined
    const end = Date.parse(expiresAt)
    let timer: ReturnType<typeof setTimeout>
    function schedule() {
      const delay = end - Date.now()
      if (delay <= 0) router.refresh()
      else timer = setTimeout(schedule, Math.min(delay, 2_147_483_647))
    }
    schedule()
    return () => clearTimeout(timer)
  }, [expiresAt, expired, completed, router])
  if (!expiresAt) return null
  const date = new Intl.DateTimeFormat(es ? 'es' : 'en-US', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
  }).format(new Date(expiresAt))
  return <p className="muted">
    <time dateTime={expiresAt}>{es ? 'Fecha límite de aprobación' : 'Approval deadline'} · {date} UTC</time>
    {expired && <strong> · {es ? 'Petición vencida. No se cobrará ningún compromiso.' : 'Expired. No pledges will be charged.'}</strong>}
  </p>
}

export function DeadlineInput({ locale }: { locale: Locale }) {
  const text = words[locale]
  return <label>{text.deadline}
    <input type="datetime-local" data-pw="petition-deadline" name="expiresAt"
      onInput={event => {
        const field = event.currentTarget
        field.setCustomValidity(field.value && field.valueAsNumber <= Date.now() ? text.future : '')
      }} />
    <small>{text.deadlineHelp}</small>
  </label>
}
