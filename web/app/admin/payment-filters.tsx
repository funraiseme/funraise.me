import Link from 'next/link'

export function PaymentFilters({
  paymentStates,
  selected,
  path,
  es,
  charity,
}: {
  paymentStates: Record<string, [string, string]>
  selected: string
  path: string
  es: boolean
  charity?: string
}) {
  return (
    <>
      <nav
        aria-label={es ? 'Estado del cobro' : 'Charge status'}
        className='row'
      >
        {Object.keys(paymentStates).map(key => (
          <Link
            prefetch={false}
            data-pw='payment-filter'
            className='quiet'
            key={key}
            aria-current={key === selected ? 'page' : undefined}
            href={path + key}
          >
            {paymentStates[key][es ? 1 : 0]}
          </Link>
        ))}
      </nav>
      {selected === 'review' && (
        <p>
          {es
            ? 'Revisa los cobros sin confirmar, las liquidaciones pendientes, los avisos sin confirmar y las retenciones.'
            : 'Check unresolved charges, delayed settlements, unconfirmed emails and holds.'}
        </p>
      )}
      {selected === 'uncertain' && (
        <p>
          {es
            ? 'Busca la orden en el procesador antes de decidir. No repitas el cobro.'
            : 'Look up the order with the processor. Do not submit another charge.'}
        </p>
      )}
      {charity && (
        <p>
          {es ? 'Solo esta organización' : 'Filtered by charity'} · {charity}
        </p>
      )}
    </>
  )
}
