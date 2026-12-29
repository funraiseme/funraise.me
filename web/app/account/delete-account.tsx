'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '../../components/ui/button'
import type { Challenge } from '../../lib/api/client/account'
import { deleteAccount, deletionCode } from '../../lib/api/client/privacy'
import { useStepFocus } from './use-step-focus'

export function Deletion({ es }: { es: boolean }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [challenge, setChallenge] = useState<Challenge>()
  const stepRef = useStepFocus(Boolean(challenge))
  const [failed, setFailed] = useState(false)
  function submit(task: () => Promise<void>) {
    start(async () => {
      setFailed(false)
      try {
        await task()
      } catch {
        setChallenge(undefined)
        setFailed(true)
      }
    })
  }
  return (
    <details>
      <summary data-pw='delete-account'>{es ? 'Eliminar mi cuenta' : 'Delete my account'}</summary>
      <p>
        {es
          ? 'Es permanente. Se eliminan el nombre, el correo, las conexiones y el acceso local a tus tarjetas. Las publicaciones y los registros financieros y de moderación se conservan sin tu nombre. Solicitamos al procesador que elimine las tarjetas guardadas. Puede conservar registros de las transacciones.'
          : 'Deletion is permanent. We remove your display name, email, follows and local access to your cards. Posts, payment and moderation records remain without your display name. We request removal of saved cards from the processor. The processor may retain transaction records.'}
      </p>
      <p>
        {es
          ? 'Cancela los compromisos abiertos y espera a que finalicen los pagos y avisos pendientes.'
          : 'Cancel open pledges and wait for pending payments and notices to finish.'}
      </p>
      {challenge ? (
        <form
          method='post'
          className='stack'
          onSubmit={event => {
            event.preventDefault()
            const code = new FormData(event.currentTarget).get('code')
            if (typeof code !== 'string' || busy) return
            submit(async () => {
              await deleteAccount(challenge.challengeId, code)
              router.refresh()
            })
          }}
        >
          {challenge.previewCode && (
            <output data-pw='preview-deletion-code'>{challenge.previewCode}</output>
          )}
          <label>
            {es
              ? 'Código de eliminación de 8 dígitos. Caduca en 10 minutos.'
              : 'Eight-digit deletion code. Expires in ten minutes.'}
            <input
              ref={stepRef}
              data-pw='deletion-code'
              name='code'
              required
              inputMode='numeric'
              pattern='[0-9]{8}'
              autoComplete='one-time-code'
            />
          </label>
          <Button
            data-pw='confirm-deletion'
            type='submit'
            busy={busy}
            label={es ? 'Eliminar mi cuenta definitivamente' : 'Permanently delete my account'}
          />
        </form>
      ) : (
        <Button
          ref={stepRef}
          data-pw='request-deletion'
          type='button'
          busy={busy}
          label={es ? 'Enviar código de eliminación' : 'Send deletion code'}
          onClick={() => submit(async () => setChallenge(await deletionCode()))}
        />
      )}
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo eliminar la cuenta. Revisa tus compromisos y solicita otro código.'
            : 'Could not delete this account. Review your pledges and request a fresh code.'}
        </p>
      )}
    </details>
  )
}
