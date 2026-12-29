'use client'
import { useState, useTransition } from 'react'
import { reportPath } from './report-path'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { Report } from '../../lib/api/server/admin'
import { clientApi } from '../../lib/api/client/instance'
import { Button } from '../../components/ui/button'
import { Control } from './control'

export function Cases({
  rows,
  history,
  es,
  postId,
}: {
  rows: Report[]
  history: boolean
  es: boolean
  postId?: string
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState(false)
  const [busy, start] = useTransition()
  const router = useRouter()
  function dismiss() {
    if (!confirmed || !selected.length) return
    start(async () => {
      try {
        await clientApi.post('/api/v1/reports/bulk/dismiss', { ids: selected })
        setSelected([])
        setConfirmed(false)
        setError(false)
        router.refresh()
      } catch {
        setError(true)
        setConfirmed(false)
      }
    })
  }
  return (
    <>
      {postId && (
        <div className='panel stack'>
          <strong>
            {es ? 'Investigación de publicación' : 'Post investigation'} · {postId}
          </strong>
          <div className='row'>
            <Link
              prefetch={false}
              href={reportPath(es, !history, postId)}
            >
              {history
                ? es
                  ? 'Denuncias pendientes'
                  : 'Open reports'
                : es
                  ? 'Ver historial'
                  : 'View history'}
            </Link>
            <Link
              prefetch={false}
              href={reportPath(es, history)}
            >
              {es ? 'Quitar filtro' : 'Clear filter'}
            </Link>
          </div>
        </div>
      )}
      {!rows.length && (
        <p>
          {history
            ? es
              ? 'Sin decisiones.'
              : 'No decisions yet.'
            : es
              ? 'Sin denuncias pendientes.'
              : 'No open reports.'}
        </p>
      )}
      {rows.map(row => (
        <article
          data-pw='report-case'
          className='panel stack'
          key={row.id}
        >
          <h2>{row.title}</h2>
          <small>
            {row.replyId
              ? es
                ? 'Respuesta denunciada'
                : 'Reported reply'
              : es
                ? 'Publicación denunciada'
                : 'Reported post'}{' '}
            · {row.createdAt} UTC
          </small>
          <p className='prose'>{row.body}</p>
          <blockquote>
            {row.reporterName} · {row.reason}
          </blockquote>
          {!postId && (
            <Link
              prefetch={false}
              data-pw='investigate'
              href={reportPath(es, history, row.postId)}
            >
              {es ? 'Investigar publicación' : 'Investigate post'} →
            </Link>
          )}
          {row.resolvedAt ? (
            <p>
              <strong>
                {row.resolution === 'hide'
                  ? es
                    ? 'Ocultado'
                    : 'Hidden'
                  : es
                    ? 'Descartada'
                    : 'Dismissed'}
              </strong>{' '}
              · {row.reviewer} · {row.resolvedAt} UTC
            </p>
          ) : (
            <>
              <label>
                <input
                  type='checkbox'
                  data-pw='select-report'
                  checked={selected.includes(row.id)}
                  disabled={busy}
                  onChange={e => {
                    setConfirmed(false)
                    setSelected(
                      e.currentTarget.checked
                        ? [...selected, row.id]
                        : selected.filter(id => id !== row.id),
                    )
                  }}
                />{' '}
                {es ? 'Seleccionar para descartar' : 'Select for dismissal'}
              </label>
              <div className='row'>
                {['hide', 'dismiss'].map(action => (
                  <Control
                    key={action}
                    es={es}
                    endpoint={`reports/${row.id}`}
                    data={{ action }}
                    label={
                      action === 'hide'
                        ? es
                          ? 'Ocultar'
                          : 'Hide content'
                        : es
                          ? 'Descartar'
                          : 'Dismiss'
                    }
                  />
                ))}
              </div>
            </>
          )}
        </article>
      ))}
      {selected.length > 0 && (
        <div className='panel stack'>
          <label>
            <input
              data-pw='confirm-dismiss'
              type='checkbox'
              checked={confirmed}
              onChange={e => setConfirmed(e.currentTarget.checked)}
            />{' '}
            {es
              ? 'Revisé las denuncias. Mantener visible el contenido.'
              : 'I reviewed the selected reports. Leave the content visible.'}
          </label>
          <Button
            type='button'
            data-pw='dismiss-selected'
            onClick={dismiss}
            disabled={!confirmed}
            busy={busy}
            label={`${es ? 'Descartar selección' : 'Dismiss selected'} (${selected.length})`}
          />
          {error && (
            <p role='alert'>
              {es ? 'Actualiza y revisa los casos.' : 'Refresh and review the cases again.'}
            </p>
          )}
        </div>
      )}
    </>
  )
}
