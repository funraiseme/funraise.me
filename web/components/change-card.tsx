'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { changePledgeCard } from '../lib/api/client/pledges'
import { TextButton } from './text-button'

type Props = {
  es: boolean
  name: string
  amount: string
  petitionId: string
  charityId: string
  cardId: string
  revision: string
}

export function ChangeCard({ es, name, amount, petitionId, charityId, cardId, revision }: Props) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function confirm() {
    if (pending) return
    setFailed(false)
    start(async () => {
      try {
        await changePledgeCard(petitionId, charityId, cardId, revision)
      } catch {
        setFailed(true)
      }
      start(() => router.refresh())
    })
  }
  return (
    <details>
      <summary data-pw='change-pledge-card'>
        {es ? 'Cambiar la tarjeta de este compromiso' : 'Change card for this pledge'}
      </summary>
      <p>
        {es
          ? `¿Usar la tarjeta predeterminada para el compromiso de ${amount} para ${name}? Los demás compromisos no cambiarán.`
          : `Use the default card for your ${amount} pledge to ${name}? Your other pledges will stay unchanged.`}
      </p>
      <TextButton
        className='compact'
        type='button'
        data-pw='confirm-pledge-card'
        busy={pending}
        onClick={confirm}
        label={es ? 'Confirmar cambio de tarjeta' : 'Confirm card change'}
      />
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo confirmar el cambio. Revisa el estado del compromiso y la tarjeta.'
            : 'Unable to confirm this change. Check the pledge status and card.'}
        </p>
      )}
    </details>
  )
}
