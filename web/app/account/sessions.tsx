'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '../../components/ui/button'
import { sessions, endSessions } from '../../lib/api/client/privacy'
import { calendar } from '../dates'

export function Sessions({ es }: { es: boolean }) {
  const router = useRouter()
  const [page, setPage] = useState<Awaited<ReturnType<typeof sessions>>>()
  const [busy, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function refresh(id?: string) {
    start(async () => {
      setFailed(false)
      try {
        if (id) await endSessions(id)
        if (id === 'all') {
          router.refresh()
          return
        }
        setPage(await sessions())
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <section className='panel stack'>
      <h2>{es ? 'Sesiones activas' : 'Active sessions'}</h2>
      <Button
        variant='outline'
        data-pw='list-sessions'
        label={es ? 'Ver sesiones' : 'Review sessions'}
        busy={busy}
        onClick={() => refresh()}
      />
      {failed && (
        <p role='alert'>
          {es ? 'No se pudieron actualizar las sesiones.' : 'Could not update sessions.'}
        </p>
      )}
      {page && (
        <>
          {page.more && (
            <p>{es ? 'Las 30 sesiones más recientes.' : 'Showing the latest 30 sessions.'}</p>
          )}
          {page.sessions.map(item => (
            <div
              className='row between'
              key={item.id}
            >
              <span>
                {item.current
                  ? es
                    ? 'Esta sesión'
                    : 'This session'
                  : es
                    ? 'Otra sesión'
                    : 'Other session'}{' '}
                · {es ? 'Caduca' : 'Expires'}{' '}
                {calendar[es ? 'es' : 'en'].minute.format(new Date(item.expiresAt))}
              </span>
              {!item.current && (
                <Button
                  data-pw='end-session'
                  variant='outline'
                  label={es ? 'Cerrar sesión' : 'End session'}
                  busy={busy}
                  onClick={() => refresh(item.id)}
                />
              )}
            </div>
          ))}
          <Button
            data-pw='end-all'
            label={es ? 'Cerrar todas las sesiones' : 'Sign out everywhere'}
            busy={busy}
            onClick={() => refresh('all')}
          />
        </>
      )}
    </section>
  )
}
