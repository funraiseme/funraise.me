'use client'

import { ApiError } from '@vouchington/api-client'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { submitPledge } from '../lib/api/client/pledges'
import type { Petition } from '../lib/api/server/petitions'
import { copy } from './copy'

type Props = {
  id: string
  locale: keyof typeof copy
  petition: Petition
}

function parseCents(amount: FormDataEntryValue | null) {
  if (typeof amount !== 'string') return null
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/u.exec(amount.trim())
  if (!match) return null
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

export function PledgeForm({ id, locale, petition }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<'saved' | 'failed' | 'unknown' | null>(null)
  const text = copy[locale]
  const dollars = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  const money = (cents: string) => dollars.formatToParts(BigInt(cents) / 100n)
    .map(part => part.type === 'fraction' ? cents.slice(-2).padStart(2, '0') : part.value).join('')
  const available = petition.charities.filter(charity => charity.ownCents === null)
  function confirmPledge(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    const charityId = data.get('charity')
    const usdCents = parseCents(data.get('amount'))
    if (!usdCents || typeof charityId !== 'string' || !available.some(item => item.charityId === charityId)) {
      setResult('failed')
      return
    }
    startTransition(async () => {
      try {
        await submitPledge(id, charityId, usdCents)
        setResult('saved')
      } catch (error) {
        setResult(error instanceof ApiError && [409, 422].includes(error.status) ? 'failed' : 'unknown')
      }
      startTransition(() => router.refresh())
    })
  }

  return (
    <form onSubmit={confirmPledge}>
      <p><strong>{money(petition.pledgedCents)}</strong> {text.pledged}</p>
      <fieldset disabled={pending} key={available.length}>
        <legend>{text.choose}</legend>
        {petition.charities.map(charity => (
          <label className="beneficiary" key={charity.charityId}>
            <input type="radio" data-pw="beneficiary" name="charity" value={charity.charityId}
              disabled={charity.ownCents !== null} required
              defaultChecked={petition.charities.length === 1 && charity.ownCents === null} />
            <b>{charity.charityName}</b>
            <span>{money(charity.pledgedCents)}</span>
            {charity.ownCents !== null && <small>{text.yourPledge} · {money(charity.ownCents)}</small>}
          </label>
        ))}
        {available.length > 0 && (
          <>
            <label className="amount">{text.amount}
              <input data-pw="pledge-amount" name="amount" required inputMode="decimal" placeholder="25.00"
                pattern="[0-9]+([.,][0-9]{1,2})?" />
            </label>
            <button data-pw="pledge-confirm" type="submit">{pending ? text.sending : text.submit}</button>
            <small>{text.previewOnly}</small>
          </>
        )}
      </fieldset>
      <output>{!pending && result === 'saved' && text.saved}</output>
      {!pending && result === 'failed' && <p role="alert">{text.failed}</p>}
      {!pending && result === 'unknown' && <p role="alert">{text.unknown}</p>}
    </form>
  )
}
