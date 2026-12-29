import Link from 'next/link'
import { href } from '../app/words'

export function HistoryFilters({ es, history }: { es: boolean; history?: string }) {
  const options = [
    { value: undefined, label: es ? 'Todos' : 'All pledges' },
    { value: 'previous', label: es ? 'Tarjeta anterior' : 'Using a previous card' },
    { value: 'problems', label: es ? 'Incidencias de pago' : 'Payment issues' },
    { value: 'receipts', label: es ? 'Recibos' : 'Receipts' },
  ]
  return (
    <nav
      aria-label={es ? 'Filtrar compromisos' : 'Filter pledges'}
      className='row'
    >
      {options.map(({ value, label }) => (
        <Link
          key={value ?? 'all'}
          prefetch={false}
          data-pw='pledge-filter'
          className={history === value ? 'button compact' : 'quiet compact'}
          aria-current={history === value ? 'page' : undefined}
          href={href('/account', es ? 'es' : 'en', { history: value })}
        >
          {label}
        </Link>
      ))}
      <a
        data-pw='manage-card'
        href='#payment-method'
      >
        {es ? 'Gestionar tarjeta' : 'Manage card'} →
      </a>
    </nav>
  )
}

export function PaymentHelp({ es, status }: { es: boolean; status: string }) {
  if (status === 'uncertain')
    return (
      <p className='muted'>
        {es
          ? 'Estamos comprobando el resultado con el procesador. No vuelvas a enviar el pago. Consulta esta página más tarde.'
          : 'We’re checking the result with the processor. Don’t submit another payment. Check this page again later.'}
      </p>
    )
  if (status !== 'declined') return null
  return (
    <p className='muted'>
      {es
        ? 'El pago fue rechazado y no se volverá a intentar. Consulta al emisor de tu tarjeta. Cambiar la tarjeta afecta a los compromisos futuros.'
        : 'This payment was declined and won’t be retried. Check with your card issuer. Replacing your card applies to future pledges.'}
    </p>
  )
}
