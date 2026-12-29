import Link from 'next/link'
import type { Update } from '../../lib/api/server/notifications'
import { href, type Locale } from '../words'
import { calendar } from '../dates'
import { formatUSD } from '../money'

const labels = {
  en: {
    approved: 'Completion approved',
    declined: 'Card declined',
    uncertain: 'Payment under review',
    refund: 'Refund recorded',
    payout: 'Grant payment recorded',
    settlement: 'Donation settled',
  },
  es: {
    approved: 'Cumplimiento aprobado',
    declined: 'Tarjeta rechazada',
    uncertain: 'Pago en revisión',
    refund: 'Reembolso registrado',
    payout: 'Subvención pagada',
    settlement: 'Donación liquidada',
  },
}
export function Updates({ items, locale }: { items: Update[]; locale: Locale }) {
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
            ? 'Últimos 20 movimientos. Se conservan al borrar la actividad social.'
            : 'Latest 20 updates. Clearing social activity keeps these records.'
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
          <time
            className='muted'
            dateTime={item.occurredAt}
          >
            {calendar[locale].minute.format(new Date(item.occurredAt))} UTC
          </time>
        </div>
      ))}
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
