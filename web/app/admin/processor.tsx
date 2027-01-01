import Link from 'next/link'
import { processorHealth } from '../../lib/api/server/processor'
import { calendar } from '../dates'
import { formatUSD } from '../money'
import { AdminMore } from './more'
import { Control } from './control'

type Health = Awaited<ReturnType<typeof processorHealth>>

function activity(complete: boolean | null, es: boolean) {
  if (complete === null) return es ? 'Sin datos' : 'No data'
  if (complete) return es ? 'Completado' : 'Complete'
  return es ? 'Incompleto' : 'Incomplete'
}

function Coverage({ es, report }: { es: boolean; report: Health }) {
  const clock = calendar[es ? 'es' : 'en'].minute
  function stamp(value: string | null) {
    return value ? `${clock.format(new Date(value))} UTC` : es ? 'Sin datos' : 'No data'
  }
  return (
    <section className='panel stack'>
      <h2>{es ? 'Conciliación del procesador' : 'Processor reconciliation'}</h2>
      <p>
        {es
          ? 'Braintree de prueba. Cada revisión compara las últimas 24 horas y recupera hasta un día pendiente. Una revisión completa puede detectar discrepancias.'
          : 'Braintree sandbox. Each scan compares the latest 24 hours and catches up on up to one missed day. A complete scan can still find discrepancies.'}
      </p>
      <dl className='ledger'>
        <div>
          <dt>{es ? 'Último intento' : 'Last attempt'}</dt>
          <dd>
            {stamp(report.lastAttemptAt)} · {activity(report.lastAttemptComplete, es)}
          </dd>
        </div>
        <div>
          <dt>{es ? 'Última revisión completa' : 'Last complete scan'}</dt>
          <dd>{stamp(report.lastCheckedAt)}</dd>
        </div>
        <div>
          <dt>{es ? 'Inicio del siguiente intervalo' : 'Next unchecked interval starts'}</dt>
          <dd>{stamp(report.nextStartAt)}</dd>
        </div>
        <div>
          <dt>
            {es
              ? 'Tiempo pendiente anterior a las últimas 24 horas'
              : 'Backlog before the latest 24 hours'}
          </dt>
          <dd>
            {report.backlogMinutes === null
              ? es
                ? 'Sin datos'
                : 'No data'
              : `${report.backlogMinutes} min`}
          </dd>
        </div>
      </dl>
    </section>
  )
}

export async function Processor({
  es,
  cursor,
  resolved,
}: {
  es: boolean
  cursor?: string
  resolved: boolean
}) {
  const report = await processorHealth(cursor, resolved)
  const locale = es ? 'es' : 'en'
  const clock = calendar[locale].minute
  const money = formatUSD(locale)
  const closed = es ? 'Discrepancias resueltas' : 'Resolved discrepancies'
  const open = es ? 'Discrepancias pendientes' : 'Open discrepancies'
  return (
    <section className='stack'>
      <Coverage
        es={es}
        report={report}
      />
      <div className='row between'>
        <h2>{resolved ? closed : open}</h2>
        <Link
          prefetch={false}
          data-pw='processor-scope'
          href={`/admin?tab=processor${resolved ? '' : '&state=resolved'}${es ? '&lang=es' : ''}`}
        >
          {resolved ? open : closed}
        </Link>
      </div>
      {!report.items.length && (
        <p>{es ? 'No hay discrepancias en esta lista.' : 'No discrepancies in this list.'}</p>
      )}
      {report.items.map(item => (
        <article
          key={item.id}
          className='panel stack'
          data-pw='processor-issue'
        >
          <h3>
            {item.kind === 'refund'
              ? es
                ? 'Reembolso'
                : 'Refund'
              : es
                ? 'Liquidación'
                : 'Settlement'}{' '}
            · {money(item.expectedCents)}
          </h3>
          <p>{item.reference}</p>
          <small>
            {es ? 'Primera detección' : 'First seen'} · {clock.format(new Date(item.firstSeenAt))}{' '}
            UTC
          </small>
          <small>
            {es ? 'Última detección' : 'Last seen'} · {clock.format(new Date(item.lastSeenAt))} UTC
          </small>
          {item.resolvedAt ? (
            <>
              <strong>
                {es ? 'Resuelta' : 'Resolved'} · {clock.format(new Date(item.resolvedAt))} UTC
              </strong>
              <p>{item.note}</p>
            </>
          ) : (
            <>
              <p>
                {es
                  ? 'Comprueba el extracto antes de cerrar el caso. La resolución no modifica los saldos. Omite los datos personales y de tarjetas.'
                  : 'Verify the statement before closing the case. Resolution leaves balances unchanged. Omit personal and card details.'}
              </p>
              <Control
                es={es}
                endpoint={`admin/processor/${item.id}/resolutions`}
                input='note'
                label={es ? 'Marcar como resuelta' : 'Mark resolved'}
              />
            </>
          )}
        </article>
      ))}
      <AdminMore
        tab='processor'
        es={es}
        state={resolved ? 'resolved' : undefined}
        cursor={report.nextCursor}
      />
    </section>
  )
}
