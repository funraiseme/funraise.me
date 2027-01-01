import { Coverage } from './processor'
import { SweepStatus } from './sweeps'
import Link from 'next/link'
import { overview } from '../../lib/api/server/overview'
import { calendar } from '../dates'
import { AdminMore } from './more'

const queues = [
  ['fulfillment', 'fulfillment', 'Evidence and challenges', 'Pruebas e impugnaciones'],
  ['reports', 'reports', 'Open reports', 'Denuncias abiertas'],
  ['charities', 'charity', 'Charity applications', 'Solicitudes de organizaciones'],
  ['collection', 'petitions', 'Awaiting collection', 'Pendientes de cobro'],
  ['grants', 'payments&state=settled', 'Grant approvals', 'Aprobaciones de subvenciones'],
  [
    'approvedGrants',
    'grants',
    'Approved grants awaiting transfer',
    'Subvenciones aprobadas por transferir',
  ],
  ['transfers', 'grants', 'Transfers awaiting confirmation', 'Transferencias por confirmar'],
  [
    'discrepancies',
    'processor',
    'Open processor discrepancies',
    'Discrepancias pendientes del procesador',
  ],
  [
    'notices',
    'payments&state=review',
    'Unconfirmed payment emails',
    'Correos de pago sin confirmar',
  ],
  ['reviews', 'payments&state=review', 'Payment review alerts', 'Alertas de revisión de pagos'],
] as const

function count(n: number) {
  return n > 100 ? '100+' : String(n)
}

export async function Overview({ es, cursor }: { es: boolean; cursor?: string }) {
  const { counts, health, sweeps, processor, statements, nextCursor } = await overview(cursor)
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
        {counts.removals > 0 && (
          <>
            {' · '}
            {es ? 'Listas para procesar' : 'Ready to process'} {count(counts.removalsDue)}
            {' · '}
            {es ? 'En curso o en espera de reintento' : 'In progress or awaiting retry'}{' '}
            {count(counts.removalsWaiting)}
          </>
        )}
      </p>
      <section className='panel stack'>
        <h2>{es ? 'Procesamiento de cobros' : 'Payment processing'}</h2>
        <p>
          {es ? 'Peticiones por enviar' : 'Petitions awaiting dispatch'} ·{' '}
          {count(counts.pendingDispatch)}
        </p>
        <p>
          {es ? 'Pendientes de liquidación' : 'Awaiting settlement'} · {count(counts.submitted)}
        </p>
        <p>
          {es ? 'Sin confirmar después de cinco minutos' : 'Unconfirmed after five minutes'} ·{' '}
          {count(counts.uncertain)}
        </p>
        {health ? (
          <>
            <p>
              {es ? 'En espera' : 'Waiting'} · {health.waiting} · {es ? 'Activos' : 'Active'} ·{' '}
              {health.active} · {es ? 'Aplazados' : 'Delayed'} · {health.delayed} ·{' '}
              {es ? 'Fallidos' : 'Failed'} · {health.failed}
            </p>
            {health.lastFailedAt && (
              <p>
                {es ? 'Último fallo en 24 horas' : 'Latest failure in 24 hours'} ·{' '}
                {calendar[es ? 'es' : 'en'].minute.format(new Date(health.lastFailedAt))}
              </p>
            )}
            <small>
              {es ? 'Último informe de la cola' : 'Last queue report'} ·{' '}
              {calendar[es ? 'es' : 'en'].minute.format(new Date(health.observedAt))}
            </small>
          </>
        ) : (
          <p>
            {es
              ? 'Sin informe de la cola en los últimos tres minutos.'
              : 'No queue report in the last three minutes.'}
          </p>
        )}
      </section>
      <Coverage
        es={es}
        report={processor}
      />
      <SweepStatus
        es={es}
        sweeps={sweeps}
      />
      <h2>{es ? 'Conciliación de extractos' : 'Statement reconciliation'}</h2>
      <p>
        {es
          ? 'Registra un extracto tras el primer cobro liquidado. Los extractos de más de 24 horas necesitan renovación.'
          : 'Register a statement after the first settled payment. Refresh statements older than 24 hours.'}
      </p>
      {!statements.length && <p>{es ? 'No hay más extractos.' : 'No statements on this page.'}</p>}
      {statements.map(item => (
        <article
          key={item.petitionId}
          className='panel stack'
        >
          <h3>
            {!item.checkedAt
              ? es
                ? 'Falta el extracto'
                : 'Missing statement'
              : item.mismatch
                ? es
                  ? 'Diferencias detectadas'
                  : 'Discrepancy detected'
                : es
                  ? 'Importes y referencias coincidentes'
                  : 'Amounts and references match'}
          </h3>
          <code>{item.petitionId}</code>
          {item.checkedAt && (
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
          )}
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
