'use client'

import { type ReactNode, useReducer } from 'react'
import { href } from '../app/words'
import { PledgeFeedback, type Notice } from './pledge-notice'

export function PledgeSignIn({ es }: { es: boolean }) {
  return (
    <p role='alert'>
      {es ? 'Tu sesión ha caducado. ' : 'Your session has expired. '}
      <a
        data-pw='pledge-sign-in'
        href={href('/account', es ? 'es' : 'en')}
        target='_blank'
        rel='noopener noreferrer'
      >
        {es ? 'Inicia sesión en otra pestaña' : 'Open a new tab to sign in'}
      </a>
      {es
        ? ' y vuelve aquí para revisar tu compromiso.'
        : ', then return here to review your pledge.'}
    </p>
  )
}

// A refresh can replace a stale revision or remove a row entirely. Keep
// feedback with the current page of results instead of the affected row.
export function PledgeList({
  es,
  empty,
  children,
}: {
  es: boolean
  empty?: string
  children: ReactNode
}) {
  const [notices, confirm] = useReducer(
    (prior: Notice[], next: Notice) => [...prior.filter(item => item.id !== next.id), next],
    [],
  )
  const title = es ? 'Mis compromisos' : 'My pledges'
  return (
    <section
      className='stack'
      aria-label={title}
    >
      <h2>{title}</h2>
      {notices.map(notice =>
        notice.error ? (
          <p
            className='panel'
            role='alert'
            key={notice.id}
          >
            {notice.text}
          </p>
        ) : (
          <output
            className='panel'
            key={notice.id}
          >
            {notice.text}
          </output>
        ),
      )}
      <PledgeFeedback value={confirm}>{children}</PledgeFeedback>
      {empty && !notices.length && <p className='muted'>{empty}</p>}
    </section>
  )
}
