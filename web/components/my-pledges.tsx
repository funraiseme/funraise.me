import { WithdrawnPledges } from './withdrawn-pledges'
import { PledgeList } from './pledge-feedback'
import { ReplaceDecline } from './replace-decline'
import { ReceiptDownload } from './receipt-download'
import { HistoryFilters, PaymentHelp, PledgeState } from './payment-help'
import { EditPledge } from './edit-pledge'
import { ChangeCard } from './change-card'
import { calendar } from '../app/dates'
import Link from 'next/link'
import { Deadline } from '../app/components/deadline'
import { CancelPledge } from './cancel-pledge'
import { pledgeHistory } from '../lib/api/server/history'
import { formatUSD } from '../app/money'
import { href, words } from '../app/words'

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
  if (history === 'withdrawn')
    return (
      <WithdrawnPledges
        locale={locale}
        cursor={cursor}
      />
    )
  const { pledges, nextCursor, hasNextPage, overview } = await pledgeHistory(cursor, history)
  const money = formatUSD(locale)
  const date = calendar[locale].day
  return (
    <PledgeList
      key={`${history ?? ''}:${cursor ?? ''}`}
      es={es}
      empty={!pledges.length && !hasNextPage ? words[locale].empty : undefined}
    >
      <p className='muted'>{words[locale].cancelPolicy}</p>
      <HistoryFilters
        overview={overview}
        es={es}
        history={history}
      />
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
            {!item.expired && (
              <PledgeState
                es={es}
                status={item.status}
              />
            )}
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
          {item.retryChargeId && cardId && (
            <ReplaceDecline
              key={`${item.retryChargeId}:${cardId}`}
              es={es}
              name={item.charityName}
              amount={money(item.pledgedCents)}
              petitionId={item.petitionId}
              authorization={{
                cardId,
                charityId: item.charityId,
                declinedId: item.retryChargeId,
                usdCents: Number(item.pledgedCents),
              }}
            />
          )}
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
              {item.cardReminder && (
                <strong>
                  {es
                    ? 'Comprueba el vencimiento de la tarjeta de este compromiso.'
                    : 'Check the expiry of the card for this pledge.'}
                </strong>
              )}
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
            <ReceiptDownload
              es={es}
              charity={item.charityName}
              amount={item.pledgedCents}
              refunded={item.refundedCents}
              reference={item.receiptReference}
              at={item.settledAt}
            />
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
    </PledgeList>
  )
}
