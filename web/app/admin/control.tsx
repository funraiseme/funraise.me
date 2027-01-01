'use client'

import { Button } from '../../components/ui/button'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { clientApi } from '../../lib/api/client/instance'

type Props = {
  endpoint: string
  label: string
  es: boolean
  input?: 'note' | 'evidence' | 'collection' | 'role' | 'eligibility'
  data?: Record<string, string | boolean>
}

export function Control({ endpoint, label, es, input, data }: Props) {
  const [failed, setFailed] = useState(false)
  const [busy, start] = useTransition()
  const router = useRouter()
  return (
    <form
      className='row'
      onSubmit={event => {
        event.preventDefault()
        const values = Object.fromEntries(new FormData(event.currentTarget))
        setFailed(false)
        start(async () => {
          try {
            await clientApi.post(`/api/v1/${endpoint}`, { ...data, ...values })
            router.refresh()
          } catch {
            setFailed(true)
          }
        })
      }}
    >
      {input === 'note' && (
        <label>
          {es ? 'Motivo de la resolución' : 'Resolution note'}
          <textarea
            name='note'
            data-pw='resolution-note'
            required
            maxLength={500}
          />
        </label>
      )}
      {input === 'evidence' && (
        <label>
          {es ? 'Pruebas de cumplimiento' : 'Evidence of completion'}
          <textarea
            name='evidence'
            data-pw='evidence'
            required
            maxLength={4000}
          />
        </label>
      )}
      {input === 'eligibility' && (
        <label>
          <input
            type='checkbox'
            required
            name='confirmed'
            value='yes'
            data-pw='eligibility-confirm'
          />
          {es
            ? 'Comprobé el nombre, el EIN y la elegibilidad actual'
            : 'I verified the legal name, EIN and current eligibility'}
        </label>
      )}
      {input === 'collection' && (
        <label>
          <input
            type='checkbox'
            data-pw='confirm-collection'
            required
          />{' '}
          {es ? 'Autorizo los cobros' : 'I authorize collection'}
        </label>
      )}
      {input === 'role' && (
        <select
          data-pw='user-role'
          aria-label={es ? 'Rol' : 'Role'}
          name='role'
          defaultValue={String(data?.role)}
        >
          <option value='member'>{es ? 'Miembro' : 'Member'}</option>
          <option value='moderator'>{es ? 'Moderador' : 'Moderator'}</option>
          <option value='staff'>{es ? 'Personal' : 'Staff'}</option>
        </select>
      )}
      <Button
        className='compact'
        busy={busy}
        data-pw='apply-change'
        label={label}
      />
      {failed && (
        <span role='alert'>
          {es ? 'No se pudo guardar el cambio.' : 'Could not save this change.'}
        </span>
      )}
    </form>
  )
}
