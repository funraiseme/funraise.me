import Link from 'next/link'
import type { Update } from '../../lib/api/server/notifications'
import { href, type Locale } from '../words'
import { calendar } from '../dates'
import { formatUSD } from '../money'

const labels = {
  en: {
    submitted: 'Collection submitted for settlement',
    approved: 'Completion approved',
    declined: 'Card declined',
    uncertain: 'Payment under review',
    refund: 'Refund recorded',
    payout: 'Grant payment recorded',
    settlement: 'Donation settled',
  },
  es: {
    submitted: 'Cobro enviado para liquidación',
    approved: 'Cumplimiento aprobado',
    declined: 'Tarjeta rechazada',
    uncertain: 'Pago en revisión',
    refund: 'Reembolso registrado',
    payout: 'Subvención pagada',
    settlement: 'Donación liquidada',
  },
}
export function Updates({
  items,
  locale,
  previous,
  nextCursor,
}: {
  items: Update[]
  locale: Locale
  previous: boolean
  nextCursor: string | null
}) {
  const es = locale === 'es'
  return (
    <section
      className='stack panel'
      data-pw='pledge-updates'
    >
      <h2>{es ? 'Mis compromisos' : 'Pledge updates'}</h2>
      <p className='muted'>
        {items.length
          ? es
            ? 'Se conservan al borrar la actividad social.'
            : 'Clearing social activity keeps these records.'
          : previous
            ? es
              ? 'No hay más movimientos.'
              : 'No older pledge updates.'
            : es
              ? 'Cuando se apruebe una petición que apoyas, verás los cambios aquí.'
              : 'When a petition you support is approved, updates will appear here.'}
      </p>
      {items.map(item => (
        <div
          className='stack movement'
          key={item.key}
        >
          <strong>
            {labels[locale][item.kind]} {item.cents && formatUSD(locale)(item.cents)}
          </strong>
          <span>
            {item.charity} ·{' '}
            {item.title ? (
              <Link
                prefetch={false}
                href={href(`/posts/${item.petitionId}`, locale)}
              >
                {item.title}
              </Link>
            ) : es ? (
              'Petición retirada'
            ) : (
              'Unavailable petition'
            )}
          </span>
          {item.kind === 'payout' && item.title && (
            <Link
              prefetch={false}
              href={href('/accounting', locale, { id: item.petitionId })}
            >
              {es ? 'Ver subvenciones y saldo de la petición' : 'View petition grants and balance'}{' '}
              →
            </Link>
          )}
          {(item.kind === 'settlement' || item.kind === 'refund') && (
            <Link
              prefetch={false}
              href={href('/account', locale, { history: 'receipts' })}
            >
              {es ? 'Ver mis recibos y reembolsos' : 'View my receipts and refunds'} →
            </Link>
          )}
          <time
            className='muted'
            dateTime={item.occurredAt}
          >
            {calendar[locale].minute.format(new Date(item.occurredAt))} UTC
          </time>
        </div>
      ))}
      {nextCursor && (
        <Link
          prefetch={false}
          href={href('/notifications', locale, { activity: nextCursor })}
        >
          {es ? 'Movimientos anteriores' : 'Older pledge updates'} →
        </Link>
      )}
      {previous && (
        <Link
          prefetch={false}
          href={href('/notifications', locale)}
        >
          {es ? 'Últimos movimientos' : 'Latest pledge updates'}
        </Link>
      )}
      <Link
        prefetch={false}
        href={href(items.length ? '/account' : '/search', locale)}
      >
        {items.length
          ? es
            ? 'Ver mis compromisos'
            : 'View my pledges'
          : es
            ? 'Explorar peticiones'
            : 'Explore petitions'}{' '}
        →
      </Link>
    </section>
  )
}
