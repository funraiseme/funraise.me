'use client'

import { TextButton } from '../../components/text-button'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { reviewCharity } from '../../lib/api/client/social'

export function Decision({
  id,
  es,
  limit,
  own,
}: {
  own: boolean
  id: string
  es: boolean
  limit: number
}) {
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const [reject, setReject] = useState(false)
  const router = useRouter()
  return (
    <form
      className='stack'
      onSubmit={event => {
        event.preventDefault()
        const reason = new FormData(event.currentTarget).get('reason')
        setFailed(false)
        start(async () => {
          try {
            await reviewCharity(
              id,
              reject
                ? { action: 'reject', reason: typeof reason === 'string' ? reason : '' }
                : { action: 'approve' },
            )
            start(() => router.refresh())
          } catch {
            setFailed(true)
          }
        })
      }}
    >
      {own && (
        <small>
          {es
            ? 'Otro administrador debe aprobar tu solicitud.'
            : 'Another administrator must approve your application.'}
        </small>
      )}
      <label>
        {es ? 'Decisión' : 'Decision'}
        <select
          required
          data-pw='charity-decision'
          defaultValue=''
          onChange={event => setReject(event.target.value === 'reject')}
        >
          <option
            value=''
            disabled
          >
            {es ? 'Seleccionar' : 'Select a decision'}
          </option>
          <option
            value='approve'
            disabled={own}
          >
            {es ? 'Aprobar' : 'Approve'}
          </option>
          <option value='reject'>{es ? 'Rechazar' : 'Reject'}</option>
        </select>
      </label>
      {reject && (
        <label>
          {es ? 'Motivo para el solicitante' : 'Reason for the applicant'}
          <textarea
            name='reason'
            maxLength={limit}
            data-pw='charity-reason'
            required
          />
        </label>
      )}
      <TextButton
        className='compact'
        busy={pending}
        data-pw='review-charity'
        label={es ? 'Guardar decisión' : 'Save decision'}
      />
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo guardar. Revisa el estado y si el EIN ya está aprobado.'
            : 'Could not save. Check the application status and whether this EIN is already approved.'}
        </p>
      )}
    </form>
  )
}
