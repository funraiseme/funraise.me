'use client'

import { useState, useTransition, type SubmitEvent } from 'react'
import { useRouter } from 'next/navigation'
import { TextButton } from '../../components/text-button'
import { clientApi } from '../../lib/api/client/instance'

type Props = { es: boolean; reminders: boolean; expirations: boolean }

export function Preferences({ es, reminders, expirations }: Props) {
  const [pending, start] = useTransition()
  const [result, setResult] = useState<'saved' | 'failed' | null>(null)
  const router = useRouter()
  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const selections = new FormData(event.currentTarget)
    setResult(null)
    start(async () => {
      try {
        await clientApi.post('/api/v1/notifications/preferences', {
          reminders: selections.has('reminders'),
          expirations: selections.has('expirations'),
        })
        setResult('saved')
        router.refresh()
      } catch {
        setResult('failed')
      }
    })
  }
  return (
    <form
      className='panel stack'
      method='post'
      onSubmit={save}
      onChange={() => setResult(null)}
    >
      <fieldset
        className='stack'
        disabled={pending}
      >
        <legend>{es ? 'Correos sobre mis compromisos' : 'Pledge emails'}</legend>
        <label className='row'>
          <input
            type='checkbox'
            name='reminders'
            data-pw='deadline-reminders'
            defaultChecked={reminders}
          />
          {es
            ? 'Recordarme durante las últimas 24 horas del plazo'
            : 'Remind me during the last 24 hours before a deadline'}
        </label>
        <label className='row'>
          <input
            type='checkbox'
            name='expirations'
            data-pw='deadline-expirations'
            defaultChecked={expirations}
          />
          {es
            ? 'Avisarme cuando venza una petición sin aprobar'
            : 'Tell me when a petition expires without approval'}
        </label>
        <small>
          {es
            ? 'Un correo de cada tipo por petición. Los recibos y confirmaciones se envían por separado.'
            : 'One email of each kind per petition. Receipts and confirmations are sent separately.'}
        </small>
        <TextButton
          data-pw='save-preferences'
          label={es ? 'Guardar preferencias' : 'Save preferences'}
          busy={pending}
          className='compact'
        />
      </fieldset>
      {result === 'saved' && (
        <output>{es ? 'Preferencias guardadas.' : 'Preferences saved.'}</output>
      )}
      {result === 'failed' && (
        <p role='alert'>
          {es
            ? 'No se pudo guardar. Inténtalo de nuevo.'
            : 'Could not save preferences. Please try again.'}
        </p>
      )}
    </form>
  )
}
