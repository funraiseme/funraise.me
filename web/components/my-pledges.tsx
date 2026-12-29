import { HistoryFilters, PaymentHelp } from './payment-help'
import { EditPledge } from './edit-pledge'
import { ChangeCard } from './change-card'
import { calendar } from '../app/dates'
import Link from 'next/link'
import { Deadline } from '../app/components/deadline'
import { CancelPledge } from './cancel-pledge'
import { pledgeHistory } from '../lib/api/server/history'
import { formatUSD } from '../app/money'
import { href, words } from '../app/words'

const states = {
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

export async function MyPledges({
  es,
  cursor,
  history,
  cardId,
}: {
  es: boolean
  cursor?: string
  history?: string
  cardId: string | null
}) {
  const locale = es ? 'es' : 'en'
  const { pledges, nextCursor, hasNextPage } = await pledgeHistory(cursor, history)
  const money = formatUSD(locale)
  const date = calendar[locale].day
  return (
    <section
      className='stack'
      aria-label={es ? 'Mis compromisos' : 'My pledges'}
    >
      <h2>{es ? 'Mis compromisos' : 'My pledges'}</h2>
      <p className='muted'>{words[locale].cancelPolicy}</p>
      <HistoryFilters
        es={es}
        history={history}
      />
      {pledges.length === 0 && !hasNextPage && <p className='muted'>{words[locale].empty}</p>}
      {pledges.map(item => (
        <article
          className='panel'
          key={`${item.petitionId}:${item.charityId}:${item.revision}`}
        >
          <div className='row between'>
            <b>{item.charityName}</b>
            <strong>{money(item.pledgedCents)}</strong>
          </div>
          <p>
            {item.title ? (
              <Link
                prefetch={false}
                data-pw='my-petition'
                href={href(`/posts/${item.petitionId}`, locale)}
              >
                {item.title}
              </Link>
            ) : es ? (
              'Petición oculta'
            ) : (
              'Hidden petition'
            )}
          </p>
          <Deadline
            es={es}
            expiresAt={item.expiresAt}
            expired={item.expired}
            completed={item.status !== 'pledged'}
          />
          <div className='row between muted'>
            <time dateTime={item.pledgedAt}>{date.format(new Date(item.pledgedAt))}</time>
            {!item.expired && <span>{states[locale][item.status]}</span>}
            <Link
              prefetch={false}
              data-pw='my-accounting'
              href={href('/accounting', locale, { id: item.petitionId })}
            >
              {words[locale].ledger} →
            </Link>
          </div>
          <PaymentHelp
            es={es}
            status={item.status}
          />
          {item.cardChangedAt && (
            <output>
              {es ? 'Tarjeta actualizada' : 'Card updated'} ·{' '}
              {date.format(new Date(item.cardChangedAt))}
            </output>
          )}
          {item.status === 'pledged' && !item.expired && item.title && cardId && (
            <>
              <p className='muted'>
                {item.currentCard
                  ? es
                    ? 'Tarjeta predeterminada'
                    : 'Default card'
                  : es
                    ? 'Tarjeta anterior'
                    : 'Previous card'}
              </p>
              {item.choices.length > 0 && (
                <EditPledge
                  es={es}
                  pledge={item}
                />
              )}
              {!item.choices.some(choice => choice.id === item.charityId) ? (
                <p>{words[locale].unverifiedBeneficiary}</p>
              ) : (
                !item.currentCard && (
                  <ChangeCard
                    key={`${cardId}:${item.revision}`}
                    es={es}
                    petitionId={item.petitionId}
                    charityId={item.charityId}
                    name={item.charityName}
                    amount={money(item.pledgedCents)}
                    cardId={cardId}
                    revision={item.revision}
                  />
                )
              )}
            </>
          )}
          {item.receiptReference && item.settledAt && (
            <details className='receipt'>
              <summary data-pw='payment-receipt'>
                {es ? 'Recibo de pago' : 'Payment receipt'}
              </summary>
              <p>
                {es
                  ? 'Pago de prueba sin validez fiscal.'
                  : 'Sandbox payment. This is not a tax receipt.'}
              </p>
              <p>
                {item.charityName} · {money(item.pledgedCents)} USD ·{' '}
                {date.format(new Date(item.settledAt))}
              </p>
              {item.refundedCents !== '0' && (
                <p>
                  {es ? 'Reembolsado' : 'Refunded'} · {money(item.refundedCents)} USD
                </p>
              )}
              <small>
                {es ? 'Referencia' : 'Reference'} · {item.receiptReference}
              </small>
            </details>
          )}
          {item.status === 'pledged' && !item.expired && (
            <CancelPledge
              revision={item.revision}
              es={es}
              petitionId={item.petitionId}
              charityId={item.charityId}
              name={item.charityName}
              amount={money(item.pledgedCents)}
            />
          )}
        </article>
      ))}
      {hasNextPage && nextCursor && (
        <Link
          prefetch={false}
          className='button quiet'
          data-pw='more-pledges'
          href={href('/account', locale, { cursor: nextCursor, history })}
        >
          {words[locale].next} →
        </Link>
      )}
    </section>
  )
}
