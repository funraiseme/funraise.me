import { Statement } from './statement'
import { NoticeReview } from './notice-review'
import { HoldRelease } from './hold-release'
import { Grant } from './grant'
import { calendar } from '../dates'
import Link from 'next/link'
import { paymentOperations } from '../../lib/api/server/admin'
import { formatUSD } from '../money'

const states: Record<string, [string, string]> = {
  all: ['All charges', 'Todos los cobros'],
  review: ['Review queue', 'Cola de revisión'],
  disputes: ['Disputes', 'Disputas'],
  uncertain: ['Needs investigation', 'Por investigar'],
  refunds: ['Refund review', 'Revisar reembolsos'],
  ready: ['Queued', 'En cola'],
  submitted: ['Submitted', 'Enviado'],
  settled: ['Settled', 'Liquidado'],
  declined: ['Declined', 'Rechazado'],
}

export async function Operations({
  es,
  userId,
  cursor,
  state,
}: {
  es: boolean
  userId: string
  cursor?: string
  state?: string
}) {
  const selected = state && Object.hasOwn(states, state) ? state : 'all'
  const { items, nextCursor } = await paymentOperations(
    selected === 'all' ? undefined : selected,
    cursor,
  )
  const label = (value: string) => states[value][es ? 1 : 0]
  const path = `/admin?tab=payments${es ? '&lang=es' : ''}&state=`
  const locale = es ? 'es' : 'en'
  const money = formatUSD(locale)
  const date = calendar[locale].minute
  return (
    <>
      <Statement es={es} />
      <nav
        aria-label={es ? 'Estado del cobro' : 'Charge status'}
        className='row'
      >
        {Object.keys(states).map(key => (
          <Link
            prefetch={false}
            data-pw='payment-filter'
            className='quiet'
            key={key}
            aria-current={key === selected ? 'page' : undefined}
            href={path + key}
          >
            {label(key)}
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
      {!items.length && <p>{es ? 'No hay cobros.' : 'No matching charges.'}</p>}
      {items.map(row => (
        <article
          className='panel stack'
          key={row.id}
        >
          <div className='row between'>
            <h2>{row.charity}</h2>
            <strong>{money(row.cents)}</strong>
          </div>
          <p>
            {label(row.state)} · {row.provider} · {date.format(new Date(row.requestedAt))} UTC
          </p>
          {row.refundedCents !== '0' && (
            <p>
              {es ? 'Reembolsado' : 'Refunded'} · {money(row.refundedCents)}
            </p>
          )}
          {row.held && (
            <strong>
              {es
                ? 'En pausa. Comprueba la visibilidad y la verificación de la organización.'
                : 'On hold. Check petition visibility and charity verification.'}
            </strong>
          )}
          <small>
            {es ? 'Orden' : 'Order'} · {row.id}
          </small>
          {row.reference && (
            <small>
              {es ? 'Referencia del procesador' : 'Processor reference'} · {row.reference}
            </small>
          )}
          {row.sentAt ? (
            <p>
              {es ? 'Correo aceptado' : 'Email accepted'} · {date.format(new Date(row.sentAt))} UTC
            </p>
          ) : (
            row.attempts !== null &&
            (row.provider !== 'preview' || row.noticeReviewable) && (
              <p>
                {row.noticeClaimedAt
                  ? es
                    ? 'Entrega sin confirmar'
                    : 'Email delivery unconfirmed'
                  : es
                    ? 'Correo pendiente'
                    : 'Email pending'}{' '}
                · {row.attempts}
              </p>
            )
          )}
          {row.noticeReviewable && row.noticeClaimedAt && row.attempts !== null && (
            <NoticeReview
              key={row.noticeClaimedAt}
              chargeId={row.id}
              claimedAt={row.noticeClaimedAt}
              attempt={row.attempts}
              es={es}
              retry={row.noticeRetryAvailable}
            />
          )}
          {row.refundReview && (
            <HoldRelease
              key={row.refundRequest?.id ?? 'refund'}
              es={es}
              chargeId={row.id}
              review={{ reason: row.refundReview, request: row.refundRequest }}
              own={row.refundRequest?.requestedBy === userId}
            />
          )}
          {row.disputeReview && (
            <HoldRelease
              key={row.disputeReview.request?.id ?? row.disputeReview.id}
              es={es}
              chargeId={row.id}
              review={row.disputeReview}
              own={row.disputeReview.request?.requestedBy === userId}
            />
          )}
          {row.state === 'settled' && (
            <Grant
              key={row.grant?.id ?? 'request'}
              es={es}
              chargeId={row.id}
              availableCents={row.availableCents}
              grant={row.grant}
              own={row.grant?.requestedBy === userId}
              held={!row.verified || !!row.refundReview || row.disputeHeld}
            />
          )}
          <Link
            prefetch={false}
            data-pw='payment-public'
            href={`/accounting?id=${row.petitionId}${es ? '&lang=es' : ''}`}
          >
            {es ? 'Ver cuentas públicas' : 'View public accounts'}
          </Link>
        </article>
      ))}
      {nextCursor && (
        <Link
          prefetch={false}
          data-pw='payment-next'
          href={`${path + selected}&cursor=${nextCursor}`}
        >
          {es ? 'Siguiente' : 'Next page'}
        </Link>
      )}
    </>
  )
}
