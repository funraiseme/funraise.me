'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { TextButton } from '../../components/text-button'
import { clientApi } from '../../lib/api/client/instance'

type Props = { chargeId: string; attempt: number; claimedAt: string; retry: boolean; es: boolean }

export function NoticeReview({ chargeId, attempt, claimedAt, retry, es }: Props) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setFailed(false)
    start(async () => {
      try {
        await clientApi.post(`/api/v1/admin/payments/${encodeURIComponent(chargeId)}/notice`, {
          attempt,
          claimedAt,
          decision: data.get('decision'),
          verificationReference: data.get('reference'),
        })
      } catch {
        setFailed(true)
      }
      start(() => router.refresh())
    })
  }
  return (
    <form
      className='stack'
      method='post'
      autoComplete='off'
      onSubmit={submit}
    >
      <strong>{es ? 'Revisar envío de correo' : 'Review email delivery'}</strong>
      <small>
        {es
          ? 'Comprueba el intento en SES. Si se desconoce el resultado, no hagas cambios. El reenvío no vuelve a cobrar.'
          : 'Check this attempt in SES. Leave unknown outcomes unchanged. A retry sends only the email.'}
      </small>
      <label>
        {es ? 'Resultado verificado' : 'Verified outcome'}
        <select
          data-pw='notice-decision'
          name='decision'
          defaultValue=''
          required
        >
          <option
            value=''
            disabled
          >
            {es ? 'Selecciona un resultado' : 'Choose outcome'}
          </option>
          <option value='accepted'>
            {es ? 'SES aceptó el mensaje' : 'SES accepted the message'}
          </option>
          {retry && (
            <option value='retry'>
              {es ? 'SES no lo aceptó. Reenviar una vez.' : 'SES did not accept it. Retry once.'}
            </option>
          )}
        </select>
      </label>
      <label>
        {es
          ? 'ID privado de verificación, sin datos personales'
          : 'Private verification ID, no personal details'}
        <input
          name='reference'
          data-pw='notice-verification'
          maxLength={128}
          pattern='[a-zA-Z0-9][a-zA-Z0-9:._\-]{0,127}'
          required
        />
      </label>
      <TextButton
        data-pw='notice-confirm'
        className='compact'
        label={es ? 'Registrar resultado' : 'Record outcome'}
        busy={busy}
      />
      {failed && (
        <p role='alert'>
          {es ? 'Comprueba el intento y tus permisos.' : 'Check the attempt and your permissions.'}
        </p>
      )}
    </form>
  )
}
