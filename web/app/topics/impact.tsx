import Link from 'next/link'
import { charityLedger } from '../../lib/api/server/accounting'
import { accountState } from '../../lib/api/server/account'
import { labels } from '../accounting/labels'
import { formatUSD } from '../money'
import { postCopy } from '../post-copy'
import { href, words, type Locale } from '../words'

export async function CharityImpact({
  id,
  locale,
  reviewable,
}: {
  id: string
  locale: Locale
  reviewable: boolean
}) {
  const [report, viewer] = await Promise.all([charityLedger(id, true), accountState()])
  const es = locale === 'es'
  const money = formatUSD(locale)
  const { totals, petitions, reviews, rating, activeCount } = report
  return (
    <section className='panel stack'>
      <div className='row between'>
        <h2>{es ? 'Apoyo recibido' : 'Fundraising'}</h2>
        <Link
          prefetch={false}
          href={href('/accounting', locale, { charity: id })}
          data-pw='charity-report'
        >
          {es ? 'Informe financiero' : 'Financial report'} →
        </Link>
      </div>
      <p className='muted'>
        {es
          ? 'Las donaciones se liquidan a favor de Funraise. Las subvenciones pagadas indican cuánto recibió la organización.'
          : 'Donations settle with Funraise. Grants paid show how much the charity received.'}
      </p>
      <dl className='ledger'>
        <div>
          <dt>{words[locale].pledgeTotal}</dt>
          <dd>{money(totals.pledgedCents)}</dd>
        </div>
        <div>
          <dt>{labels[locale].settledCents}</dt>
          <dd>{money(totals.settledCents)}</dd>
        </div>
        <div>
          <dt>{labels[locale].payoutsCents}</dt>
          <dd>{money(totals.payoutsCents)}</dd>
        </div>
      </dl>
      <h3>
        {es ? 'Peticiones activas a su favor' : 'Active petitions benefiting this charity'} (
        {activeCount})
      </h3>
      {!activeCount && (
        <p className='muted'>{es ? 'No hay peticiones activas.' : 'No active petitions.'}</p>
      )}
      {petitions.slice(0, 3).map(item => (
        <Link
          key={item.id}
          prefetch={false}
          href={href(`/posts/${item.id}`, locale)}
          data-pw='charity-petition'
        >
          {
            postCopy({ id: item.id, title: item.title ?? '', body: '' }, locale, viewer.preview)
              .title
          }
        </Link>
      ))}
      {activeCount > 0 && (
        <Link
          prefetch={false}
          href={href('/accounting', locale, { charity: id, view: 'active' })}
          data-pw='charity-active-list'
        >
          {es ? 'Ver todas las peticiones activas' : 'View all active petitions'} →
        </Link>
      )}
      {reviewable && (
        <Link
          prefetch={false}
          href={href(`/topics/${id}`, locale, { view: 'reviews' })}
          data-pw='charity-reviews'
        >
          {es ? 'Reseñas de la comunidad' : 'Community reviews'} ({reviews})
          {rating && ` · ${Number(rating).toLocaleString(locale, { minimumFractionDigits: 1 })}/5`}{' '}
          →
        </Link>
      )}
    </section>
  )
}
