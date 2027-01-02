'use client'

import { useRouter } from 'next/navigation'
import { useContext, useState, useTransition, useId, type SubmitEvent } from 'react'
import { editPledge } from '../lib/api/client/pledges'
import { formatUSD, parseCents } from '../app/money'
import { PledgeTerms } from '../app/components/pledge-terms'
import { PledgeFeedback, pledgeFailure } from './pledge-notice'
import { PledgeSignIn } from './pledge-feedback'
import { Button } from './ui/button'

type Selection = {
  petitionId: string
  charityId: string
  charityName: string
  revision: string
  pledgedCents: string
  choices: { id: string; name: string }[]
}

export function EditPledge({ es, pledge }: { es: boolean; pledge: Selection }) {
  const { petitionId, charityId, revision, choices, pledgedCents, charityName } = pledge
  const locale = es ? 'es' : 'en'
  const money = formatUSD(locale)
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const notify = useContext(PledgeFeedback)
  const [failure, setFailure] = useState<'session' | 'unknown' | null>(null)
  const [review, setReview] = useState(false)
  const [destination, setDestination] = useState(charityId)
  const padded = pledgedCents.padStart(3, '0')
  const [amount, setAmount] = useState(padded.slice(0, -2) + (es ? ',' : '.') + padded.slice(-2))
  const usdCents = parseCents(amount)
  const selected = choices.find(choice => choice.id === destination)
  const error = useId()
  const unchanged = charityId === destination && String(usdCents) === pledgedCents
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !usdCents || unchanged || !selected) return
    if (!review) {
      setFailure(null)
      setReview(true)
      return
    }
    start(async () => {
      try {
        await editPledge(petitionId, { charityId, destinationId: destination, revision, usdCents })
        notify?.({
          id: `${petitionId}:${charityId}`,
          text: es
            ? `Actualizaste tu compromiso a ${money(String(usdCents))} para ${selected.name}.`
            : `You updated your pledge to ${money(String(usdCents))} for ${selected.name}.`,
        })
      } catch (err) {
        setReview(false)
        const reason = pledgeFailure(err)
        if (reason !== 'failed') {
          setFailure(reason)
          return
        }
        notify?.({
          id: `${petitionId}:${charityId}`,
          error: true,
          text: es
            ? `No se aplicaron los cambios para ${charityName}. Revisa el estado actual del compromiso.`
            : `Changes to your pledge for ${charityName} weren’t applied. Check its current status.`,
        })
      }
      start(() => router.refresh())
    })
  }
  return (
    <details
      onToggle={event => {
        setOpen(event.currentTarget.open)
        if (!event.currentTarget.open) setReview(false)
      }}
    >
      <summary data-pw='edit-pledge'>{es ? 'Editar compromiso' : 'Edit pledge'}</summary>
      {open && (
        <form
          className='stack'
          onSubmit={submit}
        >
          {review && selected && usdCents ? (
            <>
              <output>
                {es
                  ? `¿Reemplazar ${money(pledgedCents)} para ${charityName} por ${money(String(usdCents))} para ${selected.name}? Usaremos la misma tarjeta.`
                  : `Replace ${money(pledgedCents)} for ${charityName} with ${money(String(usdCents))} for ${selected.name}? We’ll use the same card.`}
              </output>
              <PledgeTerms locale={locale} />
              <div className='row'>
                <Button
                  type='submit'
                  data-pw='confirm-pledge-edit'
                  busy={pending}
                  label={es ? 'Confirmar cambios' : 'Confirm changes'}
                />
                <Button
                  type='button'
                  variant='outline'
                  data-pw='revise-pledge'
                  disabled={pending}
                  label={es ? 'Volver' : 'Go back'}
                  onClick={() => setReview(false)}
                />
              </div>
            </>
          ) : (
            <>
              <label>
                {es ? 'Organización beneficiaria' : 'Beneficiary'}
                <select
                  data-pw='pledge-destination'
                  value={destination}
                  onChange={event => setDestination(event.target.value)}
                >
                  {!selected && (
                    <option
                      value={destination}
                      disabled
                    >
                      {es ? 'Elige una organización' : 'Choose a charity'}
                    </option>
                  )}
                  {choices.map(choice => (
                    <option
                      value={choice.id}
                      key={choice.id}
                    >
                      {choice.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {es ? 'Importe (USD)' : 'Amount (USD)'}
                <input
                  data-pw='edit-pledge-amount'
                  inputMode='decimal'
                  value={amount}
                  aria-invalid={!usdCents}
                  aria-describedby={usdCents ? undefined : error}
                  onChange={event => setAmount(event.target.value)}
                />
              </label>
              {!usdCents && (
                <small id={error}>
                  {es ? 'El importe mínimo es de 0,01 USD.' : 'Enter at least $0.01.'}
                </small>
              )}
              <Button
                type='submit'
                data-pw='review-pledge-edit'
                disabled={!selected || unchanged || !usdCents}
                label={es ? 'Revisar cambios' : 'Review changes'}
              />
              {failure === 'session' && <PledgeSignIn es={es} />}
              {failure === 'unknown' && (
                <p role='alert'>
                  {es
                    ? 'No pudimos confirmar los cambios. Revisa el compromiso.'
                    : 'We couldn’t confirm the changes. Check your pledge.'}
                </p>
              )}
            </>
          )}
        </form>
      )}
    </details>
  )
}
