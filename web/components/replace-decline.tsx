'use client'

import { useRouter } from 'next/navigation'
import { useContext, useState, useTransition } from 'react'
import { PledgeFeedback } from './pledge-notice'
import { replaceDecline } from '../lib/api/client/pledges'
import { Button } from './ui/button'

type Props = {
  es: boolean
  name: string
  amount: string
  petitionId: string
  authorization: { cardId: string; charityId: string; declinedId: string; usdCents: number }
}

export function ReplaceDecline({ es, name, amount, petitionId, authorization }: Props) {
  const router = useRouter()
  const confirm = useContext(PledgeFeedback)
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function authorize() {
    if (pending) return
    start(async () => {
      setFailed(false)
      try {
        await replaceDecline(petitionId, authorization)
        confirm?.({
          id: authorization.declinedId,
          text: es
            ? `Autorizaste otro intento de cobro de ${amount} para ${name}. Consulta el resultado en Mis compromisos.`
            : `You authorized another attempt to charge ${amount} for ${name}. Check My pledges for the result.`,
        })
      } catch {
        setFailed(true)
      }
      start(() => router.refresh())
    })
  }
  return (
    <details>
      <summary data-pw='replace-decline'>
        {es ? 'Pagar con la nueva tarjeta predeterminada' : 'Pay with the new default card'}
      </summary>
      <p>
        {es
          ? `Autorizo un único cobro de prueba de ${amount} USD a mi nueva tarjeta predeterminada para ${name}. Los demás compromisos no cambiarán.`
          : `I authorize one sandbox charge of ${amount} USD to my new default card for ${name}. My other pledges stay unchanged.`}
      </p>
      <Button
        type='button'
        data-pw='authorize-replacement'
        busy={pending}
        onClick={authorize}
        label={es ? `Autorizar ${amount} ahora` : `Authorize ${amount} now`}
      />
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo confirmar el pago. Revisa el compromiso y la tarjeta antes de continuar.'
            : 'Payment could not be confirmed. Check the pledge and card before continuing.'}
        </p>
      )}
    </details>
  )
}
