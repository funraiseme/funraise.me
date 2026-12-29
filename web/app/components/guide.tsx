import Link from 'next/link'
import { href, type Locale, words } from '../words'

const steps = {
  en: [
    ['Choose an action', 'Read the evidence required for approval and check the deadline.'],
    ['Pick a charity', 'Pledge a dollar amount to one or more charities. Each pledge is separate.'],
    [
      'Track the outcome',
      'You can cancel before approval. Collection can start immediately after approval. If the deadline passes first, you pay nothing.',
    ],
  ],
  es: [
    ['Elige una acción', 'Revisa las pruebas necesarias para la aprobación y consulta el plazo.'],
    [
      'Elige una organización',
      'Indica cuánto prometes en dólares a cada organización. Cada compromiso es independiente.',
    ],
    [
      'Sigue el resultado',
      'Puedes cancelar antes de la aprobación. El cobro puede comenzar en cuanto se apruebe la acción. Si vence el plazo antes, no pagas nada.',
    ],
  ],
}

export function Guide({ locale }: { locale: Locale }) {
  const es = locale === 'es'
  return (
    <details className='guide'>
      <summary data-pw='pledge-guide'>
        {es ? 'Cómo funcionan los compromisos' : 'How pledges work'}
      </summary>
      <ol>
        {steps[locale].map(([title, body]) => (
          <li key={title}>
            <strong>{title}</strong>
            <p>{body}</p>
          </li>
        ))}
      </ol>
      <div className='row'>
        <Link
          prefetch={false}
          className='button compact'
          href={href('/search', locale)}
        >
          {es ? 'Encontrar una causa' : 'Find a cause'}
        </Link>
        <Link
          prefetch={false}
          className='quiet compact'
          href={href('/account', locale)}
        >
          {es ? 'Configurar mi cuenta' : 'Set up my account'}
        </Link>
      </div>
      <Link
        prefetch={false}
        href={href('/terms', locale)}
      >
        {es ? 'Consultar las condiciones' : 'Read the terms'} →
      </Link>
    </details>
  )
}

export function EmptyFeed({ locale, following }: { locale: Locale; following: boolean }) {
  const es = locale === 'es'
  const message = following
    ? es
      ? 'Sigue a otras personas para ver su actividad aquí.'
      : 'Follow people to see their activity here.'
    : words[locale].empty
  return (
    <div className='panel row between'>
      <p>{message}</p>
      <Link
        prefetch={false}
        className='quiet compact'
        href={href(following ? '/people' : '/search', locale)}
      >
        {following ? words[locale].people : es ? 'Buscar' : 'Search'} →
      </Link>
    </div>
  )
}
