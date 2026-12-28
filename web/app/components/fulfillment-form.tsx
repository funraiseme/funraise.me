'use client'

import { TextButton } from '../../components/text-button'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { clientApi } from '../../lib/api/client/instance'

type Props = { es: boolean; id: string; challenge: boolean; review?: string }

export function FulfillmentForm({ es, id, challenge, review }: Props) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const path = `/petitions/${id}/fulfillment`
  const endpoint = review ? `/api/v1/admin${path}/${review}` : `/api/v1${path}`
  const accept = challenge
    ? es
      ? 'Reabrir petición'
      : 'Reopen petition'
    : es
      ? 'Aceptar pruebas'
      : 'Accept evidence'
  return (
    <form
      className='stack'
      data-pw='fulfillment-form'
      onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const values = Object.fromEntries(new FormData(form))
        setFailed(false)
        start(async () => {
          try {
            await clientApi.post(endpoint, values)
            form.reset()
            router.refresh()
          } catch {
            setFailed(true)
          }
        })
      }}
    >
      {review ? (
        <label>
          {es ? 'Decisión' : 'Decision'}
          <select
            name='decision'
            data-pw='fulfillment-decision'
            required
            defaultValue=''
          >
            <option
              value=''
              disabled
            >
              {es ? 'Elige una opción' : 'Choose a decision'}
            </option>
            <option value='accept'>{accept}</option>
            <option value='dismiss'>{es ? 'Desestimar' : 'Dismiss'}</option>
          </select>
        </label>
      ) : (
        <label>
          {es ? 'Tipo de solicitud' : 'Submission type'}
          <select
            name='kind'
            data-pw='fulfillment-kind'
          >
            <option value='evidence'>{es ? 'Aportar pruebas' : 'Submit evidence'}</option>
            {challenge && (
              <option value='challenge'>
                {es ? 'Impugnar la aprobación' : 'Challenge approval'}
              </option>
            )}
          </select>
        </label>
      )}
      <label>
        {review
          ? es
            ? 'Motivo de la decisión'
            : 'Reason for the decision'
          : es
            ? '¿Qué ocurrió? Incluye las fuentes.'
            : 'What happened? Include sources.'}
        <textarea
          data-pw='fulfillment-body'
          name={review ? 'reason' : 'body'}
          maxLength={4000}
          required
        />
      </label>
      <TextButton
        className='compact'
        data-pw='fulfillment-submit'
        busy={busy}
        label={
          review
            ? es
              ? 'Registrar decisión'
              : 'Record decision'
            : es
              ? 'Enviar al equipo'
              : 'Send to staff'
        }
      />
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo guardar. Actualiza la página para comprobar el estado.'
            : 'Could not save. Refresh to check the current review status.'}
        </p>
      )}
    </form>
  )
}
