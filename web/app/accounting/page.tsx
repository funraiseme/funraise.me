import { CharityReport } from './charity'
import { AnnualReport } from '../../components/annual-report'
import { labels } from './labels'
import { MonthPicker } from './month-picker'
import { MonthlyReport, GlobalDownload } from './monthly'
import { paymentFields, reportUrl } from './report'
import Link from 'next/link'
import { allPledges, petitionLedger } from '../../lib/api/server/accounting'
import { accountState } from '../../lib/api/server/account'
import { More } from '../feed'
import { postCopy } from '../post-copy'
import { formatUSD } from '../money'
import { href, language, words, type Locale, type SearchPage } from '../words'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ searchParams }: SearchPage) {
  const query = await searchParams
  const locale = language(query)
  const text = labels[locale]
  if (query.charity) return { title: `${text.charity} · funraise.me` }
  const title = query.id
    ? text.detail
    : query.month === undefined
      ? text.title
      : locale === 'es'
        ? 'Informe mensual'
        : 'Monthly report'
  return { title: `${title} · funraise.me` }
}

async function Detail({ id, locale }: { id: string; locale: Locale }) {
  const ledger = await petitionLedger(id)
  const money = formatUSD(locale)
  const text = labels[locale]
  return (
    <div
      lang={locale}
      className='stack'
    >
      <Link
        prefetch={false}
        href={href('/accounting', locale)}
        data-pw='all-accounts'
      >
        ← {text.back}
      </Link>
      <div className='row between'>
        <h1 className='page-title'>{text.detail}</h1>
        <a
          className='quiet'
          data-pw='download-accounting'
          download={`funraise-${id}.json`}
          href={reportUrl(id, ledger)}
        >
          {locale === 'es' ? 'Descargar informe (JSON)' : 'Download report (JSON)'}
        </a>
      </div>
      <Link
        prefetch={false}
        href={href(`/posts/${id}`, locale)}
        data-pw='accounted-post'
      >
        {words[locale].petition} · {id} →
      </Link>
      <p>{text.intro}</p>
      <div className='summary-total'>
        {words[locale].pledgeTotal} <b>{money(ledger.pledgedCents)}</b>
      </div>
      <div className='grid'>
        {ledger.charities.map(({ payment, pledgedCents }) => (
          <article
            key={payment.charityId}
            aria-label={payment.charityName}
            className='panel'
          >
            <h2>
              <Link
                prefetch={false}
                href={href(`/topics/${payment.charityId}`, locale)}
                data-pw='accounted-charity'
              >
                {payment.charityName}
              </Link>
            </h2>
            <dl className='ledger'>
              <div>
                <dt>{words[locale].pledgeTotal}</dt>
                <dd>{money(pledgedCents)}</dd>
              </div>
              {paymentFields.map(field => (
                <div key={field}>
                  <dt>{text[field]}</dt>
                  <dd>{money(payment[field])}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
      <p className='muted'>{text.explanation}</p>
      <AnnualReport
        key={id}
        es={locale === 'es'}
        petitionId={id}
      />
    </div>
  )
}

export default async function Page({ searchParams }: SearchPage) {
  const query = await searchParams
  const locale = language(query)
  if (query.charity)
    return (
      <CharityReport
        charity={query.charity}
        locale={locale}
        cursor={query.cursor}
        active={query.view === 'active'}
      />
    )
  if (query.id)
    return (
      <Detail
        id={query.id}
        locale={locale}
      />
    )
  if (query.month !== undefined)
    return (
      <MonthlyReport
        cursor={query.cursor}
        month={query.month}
        locale={locale}
      />
    )
  const [page, viewer] = await Promise.all([allPledges(query.cursor), accountState()])
  const totals = page.accounting
  const text = labels[locale]
  const money = formatUSD(locale)
  return (
    <div
      lang={locale}
      className='stack narrow'
    >
      <h1 className='page-title'>{text.title}</h1>
      <p className='muted'>{text.intro}</p>
      <div className='summary-total'>
        {words[locale].pledgeTotal} <b>{money(totals.pledgedCents)}</b>
      </div>
      <dl className='panel ledger'>
        {(
          [
            'settledCents',
            'feesCents',
            'refundsCents',
            'disputesCents',
            'payoutsCents',
            'balanceCents',
          ] as const
        ).map(field => (
          <div key={field}>
            <dt>{text[field]}</dt>
            <dd>{money(totals[field])}</dd>
          </div>
        ))}
      </dl>
      <GlobalDownload
        locale={locale}
        totals={totals}
      />
      <MonthPicker
        locale={locale}
        current={page.currentMonth}
      />
      {page.petitions.length === 0 && <p>{words[locale].empty}</p>}
      {page.petitions.map(post => (
        <Link
          prefetch={false}
          className='panel row between'
          data-pw='accounts-detail'
          key={post.id}
          href={href('/accounting', locale, { id: post.id })}
        >
          {post.title
            ? postCopy({ id: post.id, title: post.title, body: '' }, locale, viewer.preview).title
            : `${words[locale].petition} · ${post.id}`}
          <b>{money(post.pledgedCents)} →</b>
        </Link>
      ))}
      <More
        path='/accounting'
        locale={locale}
        query={query}
        cursor={page.nextCursor}
      />
    </div>
  )
}
