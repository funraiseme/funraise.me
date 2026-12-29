import Link from 'next/link'
import { overview } from '../../lib/api/server/admin'
import { calendar } from '../dates'
import { AdminMore } from './more'

const queues = [
  ['fulfillment', 'fulfillment', 'Evidence and challenges', 'Pruebas e impugnaciones'],
  ['reports', 'reports', 'Open reports', 'Denuncias abiertas'],
  ['charities', 'charity', 'Charity applications', 'Solicitudes de organizaciones'],
  ['collection', 'petitions', 'Awaiting collection', 'Pendientes de cobro'],
  ['grants', 'payments&state=settled', 'Grant approvals', 'Aprobaciones de subvenciones'],
  ['reviews', 'payments&state=review', 'Payment review alerts', 'Alertas de revisión de pagos'],
] as const

function count(n: number) {
  return n > 100 ? '100+' : String(n)
}

export async function Overview({ es, cursor }: { es: boolean; cursor?: string }) {
  const { counts, statements, nextCursor } = await overview(cursor)
  const language = es ? '&lang=es' : ''
  return (
    <>
      <h2>{es ? 'Tareas pendientes' : 'Pending work'}</h2>
      <div className='grid'>
        {queues.map(([key, tab, en, spanish]) => (
          <Link
            key={key}
            className='panel row between'
            data-pw='work-queue'
            prefetch={false}
            href={`/admin?tab=${tab}${language}`}
          >
            <span>{es ? spanish : en}</span>
            <strong>{count(counts[key])}</strong>
          </Link>
        ))}
      </div>
      <p className='muted'>
        {es ? 'Tarjetas pendientes de eliminación' : 'Pending card removals'} ·{' '}
        {count(counts.removals)}
      </p>
      <h2>{es ? 'Conciliación de extractos' : 'Statement reconciliation'}</h2>
      <p>
        {es
          ? 'Solo se incluyen peticiones con un extracto registrado. Los extractos de más de 24 horas necesitan renovación.'
          : 'Only petitions with a registered statement are shown. Refresh statements older than 24 hours.'}
      </p>
      {!statements.length && <p>{es ? 'No hay más extractos.' : 'No statements on this page.'}</p>}
      {statements.map(item => (
        <article
          key={item.petitionId}
          className='panel stack'
        >
          <h3>
            {item.mismatch
              ? es
                ? 'Diferencias detectadas'
                : 'Discrepancy detected'
              : es
                ? 'Importes y referencias coincidentes'
                : 'Amounts and references match'}
          </h3>
          <code>{item.petitionId}</code>
          <p>
            {calendar[es ? 'es' : 'en'].day.format(new Date(item.checkedAt))} ·{' '}
            {item.stale
              ? es
                ? 'Actualizar extracto'
                : 'Refresh statement'
              : es
                ? 'Vigente'
                : 'Current'}
          </p>
        </article>
      ))}
      <AdminMore
        tab='overview'
        es={es}
        cursor={nextCursor}
      />
    </>
  )
}
