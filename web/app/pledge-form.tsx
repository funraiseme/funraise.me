'use client'

import { canPledge } from './pledge-eligibility'
import { PledgeChoices } from './components/beneficiaries'
import { Button } from '../components/ui/button'
import { pledgeFailure } from '../components/pledge-notice'
import { PledgeSignIn } from '../components/pledge-feedback'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useRef, useState, useTransition, type SubmitEvent } from 'react'
import { submitPledge } from '../lib/api/client/pledges'
import type { Post } from '../lib/api/server/social'
import { href, words } from './words'
import { copy } from './copy'
import { PledgeTerms } from './components/pledge-terms'
import { Deadline } from './components/deadline'
import { formatUSD, parseCents } from './money'

type Props = {
  id: string
  locale: keyof typeof copy
  petition: Pick<Post, 'charities' | 'pledgedCents' | 'completed' | 'expired' | 'expiresAt'>
  preview: boolean
  guest: boolean
  needsCard: boolean
}

export function PledgeForm({ id, locale, petition, preview, guest, needsCard }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<
    'invalid' | 'saved' | 'failed' | 'unknown' | 'session' | null
  >(null)
  const amountInput = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const reviewId = useId()
  const [amount, setAmount] = useState('')
  const [choice, setChoice] = useState('')
  const text = copy[locale]
  const money = formatUSD(locale)
  const labels = words[locale]
  const open = !petition.completed && !petition.expired
  const closed = !open || needsCard
  const available = petition.charities.filter(canPledge)
  const canChoose = !closed && available.length > 0
  const selected =
    petition.charities.length === 1 ? available[0] : available.find(item => item.id === choice)
  const cents = parseCents(amount)
  function confirmPledge(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || closed) return
    if (!cents) {
      setResult('invalid')
      amountInput.current?.focus()
      return
    }
    if (!selected) {
      setResult('failed')
      return
    }
    startTransition(async () => {
      try {
        await submitPledge(id, selected.id, cents, guest)
        setChoice('')
        setAmount('')
        setResult('saved')
      } catch (err) {
        const failure = pledgeFailure(err)
        setResult(failure)
        if (failure !== 'failed') return
      }
      startTransition(() => router.refresh())
    })
  }

  return (
    <form
      onSubmit={confirmPledge}
      onChange={() => setResult(null)}
    >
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
        <legend>{canChoose ? text.choose : labels.charity}</legend>
        <PledgeChoices
          charities={petition.charities}
          locale={locale}
          preview={preview}
          selectedId={selected?.id}
          setChoice={setChoice}
        />
        {canChoose && (
          <>
            <label className='amount'>
              {text.amount}
              <input
                data-pw='pledge-amount'
                name='amount'
                required
                inputMode='decimal'
                ref={amountInput}
                aria-invalid={result === 'invalid'}
                aria-describedby={result === 'invalid' ? errorId : undefined}
                value={amount}
                onChange={event => setAmount(event.currentTarget.value)}
                placeholder={locale === 'es' ? '25,00' : '25.00'}
                pattern='[0-9]+([.,][0-9]{1,2})?'
              />
            </label>
            {result === 'invalid' && (
              <p
                id={errorId}
                role='alert'
              >
                {text.failed} {text.enterAmount}
              </p>
            )}
            <div
              className='pledge-review'
              data-pw='pledge-review'
              id={reviewId}
              aria-live='polite'
              aria-atomic='true'
            >
              {!selected ? (
                text.selectFirst
              ) : !cents ? (
                text.enterAmount
              ) : (
                <>
                  {text.review} · <b>{money(String(cents))}</b> · {selected.name}
                </>
              )}
            </div>
            <small>{text.recipient}</small>
            <Button
              data-pw='pledge-confirm'
              aria-describedby={reviewId}
              type='submit'
              label={pending ? text.sending : preview ? text.submit : labels.confirm}
            />
            <small>{preview ? text.previewOnly : labels.charge}</small>
            {!guest && <small>{labels.cancelPolicy}</small>}
            <PledgeTerms locale={locale} />
          </>
        )}
      </fieldset>
      {petition.completed && <p className='eyebrow'>{labels.complete}</p>}
      {open && needsCard && available.length > 0 && (
        <>
          {guest && <p>{text.setup}</p>}
          <Link
            prefetch={false}
            className='button'
            data-pw='card-setup'
            href={href('/account', locale, { petition: id })}
          >
            {guest ? labels.signedOut : labels.addCard}
          </Link>
        </>
      )}
      <output>{!pending && result === 'saved' && text.saved}</output>
      {!pending && (
        <>
          {result === 'failed' && <p role='alert'>{text.failed}</p>}
          {result === 'session' && <PledgeSignIn es={locale === 'es'} />}
          {result === 'unknown' && <p role='alert'>{text.unknown}</p>}
        </>
      )}
    </form>
  )
}
