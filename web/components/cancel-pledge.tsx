'use client'

import { Button } from './ui/button'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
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
  const [failed, setFailed] = useState(false)
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function cancel() {
    if (pending) return
    setFailed(false)
    startTransition(async () => {
      try {
        await revokePledge(petitionId, charityId, revision)
      } catch {
        setFailed(true)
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
                setFailed(false)
              }}
              label={es ? 'Mantener compromiso' : 'Keep pledge'}
            />
          </div>
          {failed && (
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
