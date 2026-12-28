'use client'

import { TextButton } from '../components/text-button'
import { ApiError } from '@vouchington/api-client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { submitPledge } from '../lib/api/client/pledges'
import type { Post } from '../lib/api/server/social'
import { href, words } from './words'
import { copy } from './copy'
import { Deadline } from './components/deadline'
import { formatUSD } from './money'

type Props = {
  id: string
  locale: keyof typeof copy
  petition: Pick<Post, 'charities' | 'pledgedCents' | 'completed' | 'expired' | 'expiresAt'>
  preview: boolean
  guest: boolean
  needsCard: boolean
}

function parseCents(amount: FormDataEntryValue | null) {
  if (typeof amount !== 'string') return null
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/u.exec(amount.trim())
  if (!match) return null
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

export function PledgeForm({ id, locale, petition, preview, guest, needsCard }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<'saved' | 'failed' | 'unknown' | null>(null)
  const text = copy[locale]
  const money = formatUSD(locale)
  const labels = words[locale]
  const closed = petition.completed || petition.expired || needsCard
  const available = petition.charities.filter(charity => charity.ownCents === null)
  function confirmPledge(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || closed) return
    const data = new FormData(event.currentTarget)
    const charityId = data.get('charity')
    const usdCents = parseCents(data.get('amount'))
    if (
      !usdCents ||
      typeof charityId !== 'string' ||
      !available.some(item => item.id === charityId)
    ) {
      setResult('failed')
      return
    }
    startTransition(async () => {
      try {
        await submitPledge(id, charityId, usdCents, guest)
        setResult('saved')
      } catch (err) {
        setResult(err instanceof ApiError && [409, 422].includes(err.status) ? 'failed' : 'unknown')
      }
      startTransition(() => router.refresh())
    })
  }

  return (
    <form onSubmit={confirmPledge}>
      <p>
        <strong>{money(petition.pledgedCents)}</strong> {text.pledged}
      </p>
      <Deadline
        es={locale === 'es'}
        expiresAt={petition.expiresAt}
        expired={petition.expired}
        completed={petition.completed}
      />
      <fieldset
        disabled={pending || closed}
        key={available.length}
      >
        <legend>{closed ? labels.charity : text.choose}</legend>
        {petition.charities.map(charity => (
          <label
            className='beneficiary'
            key={charity.id}
          >
            <input
              type='radio'
              data-pw='beneficiary'
              name='charity'
              value={charity.id}
              disabled={charity.ownCents !== null}
              required
              defaultChecked={petition.charities.length === 1 && charity.ownCents === null}
            />
            <b>{charity.name}</b>
            <span>{money(charity.pledgedCents)}</span>
            {charity.ownCents !== null && (
              <small>
                {preview ? text.yourPledge : labels.own} · {money(charity.ownCents)}
              </small>
            )}
          </label>
        ))}
        {!closed && available.length > 0 && (
          <>
            <label className='amount'>
              {text.amount}
              <input
                data-pw='pledge-amount'
                name='amount'
                required
                inputMode='decimal'
                placeholder='25.00'
                pattern='[0-9]+([.,][0-9]{1,2})?'
              />
            </label>
            <small>{text.recipient}</small>
            <TextButton
              data-pw='pledge-confirm'
              type='submit'
              label={pending ? text.sending : preview ? text.submit : labels.confirm}
            />
            <small>{preview ? text.previewOnly : labels.charge}</small>
            {!guest && <small>{labels.cancelPolicy}</small>}
          </>
        )}
      </fieldset>
      {petition.completed && <p className='eyebrow'>{labels.complete}</p>}
      {!petition.completed && !petition.expired && needsCard && (
        <Link
          className='button'
          data-pw='card-setup'
          href={href('/account', locale)}
        >
          {guest ? labels.signedOut : labels.addCard}
        </Link>
      )}
      <output>{!pending && result === 'saved' && text.saved}</output>
      {!pending && result === 'failed' && <p role='alert'>{text.failed}</p>}
      {!pending && result === 'unknown' && <p role='alert'>{text.unknown}</p>}
    </form>
  )
}
