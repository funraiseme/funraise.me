import Link from 'next/link'
import { grantAllocations } from '../../lib/api/server/admin'
import { formatUSD } from '../money'
import { AdminMore } from './more'

export async function Grants({ es, cursor }: { es: boolean; cursor?: string }) {
  const { items, nextCursor } = await grantAllocations(cursor)
  const money = formatUSD(es ? 'es' : 'en')
  const labels = {
    proposedCents: es ? 'Por aprobar' : 'Awaiting approval',
    pendingCents: es ? 'Transferencia pendiente' : 'Transfer pending',
    approvedCents: es ? 'Aprobado sin pago registrado' : 'Approved without a recorded payout',
    payoutsCents: es ? 'Pagos registrados' : 'Recorded payouts',
  }
  return (
    <section className='stack'>
      <h2>{es ? 'Subvenciones por organización' : 'Grants by charity'}</h2>
      <p>
        {es
          ? 'Compara cada transferencia con el informe externo antes de registrar pagos. Las aprobaciones no reducen el saldo.'
          : 'Compare transfers against the external report before recording payouts. Approvals leave the balance unchanged.'}
      </p>
      {!items.length && <p>{es ? 'No hay subvenciones.' : 'No grants yet.'}</p>}
      {items.map(item => (
        <article
          className='panel stack'
          key={item.id}
        >
          <h3>{item.charityName}</h3>
          <dl className='ledger'>
            {(['proposedCents', 'approvedCents', 'pendingCents', 'payoutsCents'] as const).map(
              field => (
                <div key={field}>
                  <dt>{labels[field]}</dt>
                  <dd>{money(item[field])}</dd>
                </div>
              ),
            )}
          </dl>
          {item.unmatched > 0 && (
            <strong>
              {es ? 'Pagos sin asignación coincidente' : 'Payouts without a matching allocation'} ·{' '}
              {item.unmatched}
            </strong>
          )}
          {item.outstanding > 0 && (
            <Link
              prefetch={false}
              data-pw='review-allocations'
              href={`/admin?tab=payments&state=grants&charity=${item.id}${es ? '&lang=es' : ''}`}
            >
              {es ? 'Revisar asignaciones pendientes' : 'Review outstanding allocations'} ·{' '}
              {item.outstanding}
            </Link>
          )}
        </article>
      ))}
      <AdminMore
        tab='grants'
        es={es}
        cursor={nextCursor}
      />
    </section>
  )
}
