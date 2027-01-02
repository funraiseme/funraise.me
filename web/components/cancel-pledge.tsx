'use client'

import { PledgeFeedback, pledgeFailure } from './pledge-notice'
import { PledgeSignIn } from './pledge-feedback'
import { Button } from './ui/button'
import { useRouter } from 'next/navigation'
import { useContext, useState, useTransition } from 'react'
import { revokePledge } from '../lib/api/client/pledges'

type Props = {
  es: boolean
  revision: string
  petitionId: string
  charityId: string
  name: string
  amount: string
}

export function CancelPledge({ es, petitionId, charityId, name, amount, revision }: Props) {
  const [confirming, setConfirming] = useState(false)
  const notify = useContext(PledgeFeedback)
  const [failure, setFailure] = useState<'session' | 'unknown' | null>(null)
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function cancel() {
    if (pending) return
    setFailure(null)
    startTransition(async () => {
      try {
        await revokePledge(petitionId, charityId, revision)
        notify?.({
          id: `${petitionId}:${charityId}`,
          text: es
            ? `Cancelaste el compromiso de ${amount} para ${name}.`
            : `You canceled your ${amount} pledge to ${name}.`,
        })
      } catch (err) {
        const reason = pledgeFailure(err)
        if (reason !== 'failed') {
          setFailure(reason)
          return
        }
        setConfirming(false)
        notify?.({
          id: `${petitionId}:${charityId}`,
          error: true,
          text: es
            ? `No se pudo cancelar el compromiso para ${name}. Revisa su estado actual.`
            : `We couldn’t cancel your pledge to ${name}. Check its current status.`,
        })
      }
      startTransition(() => router.refresh())
    })
  }
  return (
    <div className='cancel-pledge'>
      {confirming ? (
        <>
          <p>
            {es
              ? `¿Cancelar el compromiso de ${amount} para ${name}?`
              : `Cancel your ${amount} pledge to ${name}?`}
          </p>
          <div className='row'>
            <Button
              className='compact'
              type='button'
              data-pw='confirm-cancel'
              busy={pending}
              onClick={cancel}
              label={es ? 'Confirmar cancelación' : 'Confirm cancellation'}
            />
            <Button
              className='quiet compact'
              type='button'
              data-pw='keep-pledge'
              busy={pending}
              onClick={() => {
                setConfirming(false)
                setFailure(null)
              }}
              label={es ? 'Mantener compromiso' : 'Keep pledge'}
            />
          </div>
          {failure === 'session' && <PledgeSignIn es={es} />}
          {failure === 'unknown' && (
            <p role='alert'>
              {es
                ? 'No se pudo confirmar la cancelación. Revisa el estado del compromiso.'
                : 'Cancellation could not be confirmed. Check your pledge status.'}
            </p>
          )}
        </>
      ) : (
        <Button
          className='quiet compact'
          type='button'
          data-pw='cancel-pledge'
          onClick={() => setConfirming(true)}
          label={es ? 'Cancelar compromiso' : 'Cancel pledge'}
        />
      )}
    </div>
  )
}
