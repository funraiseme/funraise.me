import Link from 'next/link'
import { href } from '../app/words'

const pledgeStates = {
  en: {
    pledged: 'Pledged',
    approved: 'Completion confirmed',
    ready: 'Queued for collection',
    submitted: 'Payment submitted',
    uncertain: 'Awaiting reconciliation',
    declined: 'Declined',
    settled: 'Settled',
  },
  es: {
    pledged: 'Compromiso registrado',
    approved: 'Cumplimiento confirmado',
    ready: 'Pendiente de cobro',
    submitted: 'Pago enviado',
    uncertain: 'Por conciliar',
    declined: 'Rechazado',
    settled: 'Liquidado',
  },
}

export function PledgeState({ es, status }: { es: boolean; status: keyof typeof pledgeStates.en }) {
  return <span>{pledgeStates[es ? 'es' : 'en'][status]}</span>
}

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
        ? 'El pago fue rechazado. No se volverá a intentar automáticamente. Si puedes continuar, cambia la tarjeta predeterminada y autoriza un nuevo cobro aquí.'
        : 'This payment was declined. There is no automatic retry. To try again where eligible, replace your default card and authorize a new charge here.'}
    </p>
  )
}
