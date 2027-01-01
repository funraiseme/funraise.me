import { ledgerCsv } from '../../components/ledger-csv'
import Link from 'next/link'
import { charityLedger } from '../../lib/api/server/accounting'
import { accountState } from '../../lib/api/server/account'
import { More } from '../feed'
import { formatUSD } from '../money'
import { href, words, type Locale } from '../words'
import { postCopy } from '../post-copy'
import { paymentFields } from './report'
import { labels } from './labels'

type Report = Awaited<ReturnType<typeof charityLedger>>
const fields = ['pledgedCents', ...paymentFields] as const

function download(report: Report) {
  const data = {
    charityId: report.charityId,
    charityName: report.charityName,
    currency: report.currency,
    scope: 'charity',
    period: 'lifetime',
    petitionCount: report.petitionCount,
    testLedger: true,
    totals: Object.fromEntries(fields.map(key => [key, report.totals[key]])),
  }
  return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data, null, 2))}`
}

function Totals({ locale, totals }: { locale: Locale; totals: Report['totals'] }) {
  const money = formatUSD(locale)
  return (
    <dl className='ledger'>
      {fields.map(key => (
        <div key={key}>
          <dt>{key === 'pledgedCents' ? words[locale].pledgeTotal : labels[locale][key]}</dt>
          <dd>{money(totals[key])}</dd>
        </div>
      ))}
    </dl>
  )
}

type Props = { charity: string; locale: Locale; active: boolean; cursor?: string }
export async function CharityReport({ charity, locale, active, cursor }: Props) {
  const [report, viewer] = await Promise.all([
    charityLedger(charity, active, cursor),
    accountState(),
  ])
  const es = locale === 'es'
  const profile = href(`/topics/${charity}`, locale)
  const activeLabel = es ? 'Peticiones activas' : 'Active petitions'
  return (
    <div
      lang={locale}
      className='stack narrow'
    >
      <Link
        prefetch={false}
        href={profile}
        data-pw='beneficiary-profile'
      >
        ← {es ? 'Perfil de la organización' : 'Charity profile'}
      </Link>
      <h1 className='page-title'>{report.charityName}</h1>
      <p>{labels[locale].intro}</p>
      <section className='panel stack'>
        <h2>{es ? 'Totales históricos' : 'All-time totals'}</h2>
        <Totals
          locale={locale}
          totals={report.totals}
        />
        <p className='muted'>{labels[locale].explanation}</p>
        <a
          className='quiet'
          href={download(report)}
          download={`funraise-charity-${charity}.json`}
          data-pw='charity-download'
        >
          {es ? 'Descargar totales históricos (JSON)' : 'Download all-time totals (JSON)'}
        </a>
        <a
          className='quiet'
          data-pw='charity-csv'
          download={`funraise-charity-${charity}.csv`}
          href={ledgerCsv(
            {
              period: 'lifetime',
              charityId: report.charityId,
              charityName: report.charityName,
              petitionCount: report.petitionCount,
            },
            fields,
            [report.totals],
          )}
        >
          {es ? 'Descargar totales históricos (CSV)' : 'Download all-time totals (CSV)'}
        </a>
      </section>
      <nav
        className='tabs'
        aria-label={es ? 'Estado de la petición' : 'Petition status'}
      >
        <Link
          prefetch={false}
          href={href('/accounting', locale, { charity })}
          data-pw='beneficiary-all'
          aria-current={!active ? 'page' : undefined}
        >
          {labels[locale].back} ({report.petitionCount})
        </Link>
        <Link
          prefetch={false}
          href={href('/accounting', locale, { charity, view: 'active' })}
          data-pw='beneficiary-active'
          aria-current={active ? 'page' : undefined}
        >
          {activeLabel} ({report.activeCount})
        </Link>
      </nav>
      {!report.petitions.length && <p>{words[locale].empty}</p>}
      {report.petitions.map(item => (
        <article
          className='panel stack'
          key={item.id}
        >
          <h2>
            {item.title ? (
              <Link
                prefetch={false}
                href={href(`/posts/${item.id}`, locale)}
                data-pw='beneficiary-post'
              >
                {
                  postCopy({ id: item.id, title: item.title, body: '' }, locale, viewer.preview)
                    .title
                }
              </Link>
            ) : (
              `${words[locale].petition} · ${item.id}`
            )}
          </h2>
          <Totals
            locale={locale}
            totals={item}
          />
          <Link
            prefetch={false}
            href={href('/accounting', locale, { id: item.id })}
            data-pw='beneficiary-breakdown'
          >
            {labels[locale].detail} →
          </Link>
        </article>
      ))}
      <More
        path='/accounting'
        locale={locale}
        query={{ charity, view: active ? 'active' : undefined }}
        cursor={report.nextCursor}
      />
    </div>
  )
}
