'use client'

import { TextButton } from '../../components/text-button'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { clientApi } from '../../lib/api/client/instance'

export function Acknowledge({ id, es }: { id: string; es: boolean }) {
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const router = useRouter()
  function acknowledge() {
    setFailed(false)
    start(async () => {
      try {
        await clientApi.post(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {})
        router.refresh()
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <div className='row'>
      <TextButton
        className='quiet compact'
        busy={pending}
        type='button'
        data-pw='mark-read'
        onClick={acknowledge}
        label={es ? 'Marcar como leída' : 'Mark as read'}
      />
      {failed && <span role='alert'>{es ? 'Inténtalo de nuevo.' : 'Please try again.'}</span>}
    </div>
  )
}
