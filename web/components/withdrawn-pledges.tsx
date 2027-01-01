import Link from 'next/link'
import { calendar } from '../app/dates'
import { More } from '../app/feed'
import { formatUSD } from '../app/money'
import { href, type Locale } from '../app/words'
import { withdrawnPledges } from '../lib/api/server/history'

export async function WithdrawnPledges({ locale, cursor }: { locale: Locale; cursor?: string }) {
  const es = locale === 'es'
  const { items, nextCursor, hasNextPage } = await withdrawnPledges(cursor)
  const money = formatUSD(locale)
  const timestamp = calendar[locale].minute
  return (
    <section className='stack'>
      <h2>{es ? 'Compromisos cancelados o reemplazados' : 'Canceled or replaced pledges'}</h2>
      <p className='muted'>
        {es
          ? 'Estas versiones se retiraron sin cobro. Si editaste un compromiso, consulta la versión actual en Mis compromisos.'
          : 'These versions ended without a charge. If you edited a pledge, check My pledges for the current version.'}
      </p>
      <Link
        data-pw='current-pledges'
        prefetch={false}
        href={href('/account', locale)}
      >
        ← {es ? 'Mis compromisos' : 'My pledges'}
      </Link>
      {!items.length && !hasNextPage && (
        <p>
          {es
            ? 'No hay compromisos cancelados o reemplazados.'
            : 'No canceled or replaced pledges.'}
        </p>
      )}
      {items.map(item => (
        <article
          className='panel stack'
          key={item.id}
        >
          <div className='row between'>
            <b>{item.charityName}</b>
            <strong>{money(item.pledgedCents)}</strong>
          </div>
          <p>{item.title ?? (es ? 'Petición oculta' : 'Hidden petition')}</p>
          <small>
            {es ? 'Creado' : 'Pledged'} ·{' '}
            <time dateTime={item.pledgedAt}>{timestamp.format(new Date(item.pledgedAt))} UTC</time>
          </small>
          <small>
            {es ? 'Retirado' : 'Withdrawn'} ·{' '}
            <time dateTime={item.withdrawnAt}>
              {timestamp.format(new Date(item.withdrawnAt))} UTC
            </time>
          </small>
        </article>
      ))}
      {hasNextPage && (
        <More
          path='/account'
          locale={locale}
          query={{ history: 'withdrawn' }}
          cursor={nextCursor}
        />
      )}
    </section>
  )
}
