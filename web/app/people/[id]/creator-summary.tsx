import type { CreatorResults } from '../../../lib/api/server/discovery'
import { formatUSD } from '../../money'
import { href, type Locale } from '../../words'
import Link from 'next/link'

const options = { style: 'percent', maximumFractionDigits: 1, roundingMode: 'floor' } as const
const percent = {
  en: new Intl.NumberFormat('en', options),
  es: new Intl.NumberFormat('es', options),
}

const dateOptions = { month: 'short', year: 'numeric', timeZone: 'UTC' } as const
const dates = {
  en: new Intl.DateTimeFormat('en', dateOptions),
  es: new Intl.DateTimeFormat('es', dateOptions),
}

type SummaryProps = {
  results: CreatorResults
  locale: Locale
  path: string
  cursor?: string
  charity?: string
}

function Breakdown({ results, locale, path, cursor, charity }: SummaryProps) {
  const es = locale === 'es'
  const money = formatUSD(locale)
  const date = dates[locale]
  function totals(bucket: CreatorResults['months'][number] | CreatorResults['charities'][number]) {
    return (
      <dd>
        {bucket.pledges.toLocaleString(locale)} · {money(bucket.pledgedCents)} ·{' '}
        {money(bucket.settledCents)}
      </dd>
    )
  }
  return (
    <>
      <p className='muted'>
        {es
          ? 'Cada fila muestra el número de compromisos vigentes, el importe comprometido y el importe bruto liquidado. El mes corresponde a la fecha del compromiso (UTC).'
          : 'Each row shows the number of current pledges, amount pledged and gross amount settled. Months refer to when pledges were made (UTC).'}
      </p>
      <details>
        <summary>
          {es ? 'Compromisos de los últimos 12 meses' : 'Pledges over the last 12 months'}
        </summary>
        <dl className='ledger'>
          {results.months.map(row => (
            <div key={row.month}>
              <dt>{date.format(new Date(`${row.month}-01T00:00:00Z`))}</dt>
              {totals(row)}
            </div>
          ))}
        </dl>
      </details>
      <h3>{es ? 'Por organización · todo el historial' : 'By charity · all time'}</h3>
      <dl className='ledger'>
        {results.charities.map(row => (
          <div key={row.id}>
            <dt>
              <Link
                prefetch={false}
                data-pw='creator-charity'
                href={href(`/topics/${row.id}`, locale)}
              >
                {row.name}
              </Link>
            </dt>
            {totals(row)}
          </div>
        ))}
      </dl>
      {charity && (
        <Link
          prefetch={false}
          data-pw='creator-first-charities'
          href={href(path, locale, { cursor })}
        >
          {es ? 'Primeras organizaciones' : 'First charities'}
        </Link>
      )}
      {results.nextCharityCursor && (
        <Link
          prefetch={false}
          data-pw='creator-more-charities'
          href={href(path, locale, { cursor, charity: results.nextCharityCursor })}
        >
          {es ? 'Más organizaciones' : 'More charities'} →
        </Link>
      )}
    </>
  )
}

export function CreatorSummary(props: SummaryProps) {
  const { results, locale } = props
  const es = locale === 'es'
  const money = formatUSD(locale)
  const title = es ? 'Peticiones públicas' : 'Across public petitions'
  const rate = percent[locale].format(results.fulfilled / results.petitions)
  return (
    <section
      className='panel stack'
      aria-label={title}
    >
      <h2>{title}</h2>
      <dl className='ledger'>
        <div>
          <dt>{es ? 'Cumplidas' : 'Fulfilled'}</dt>
          <dd>
            {results.fulfilled.toLocaleString(locale)} / {results.petitions.toLocaleString(locale)}{' '}
            · {rate}
          </dd>
        </div>
        <div>
          <dt>{es ? 'Personas únicas' : 'Distinct supporters'}</dt>
          <dd>{results.supporters.toLocaleString(locale)}</dd>
        </div>
        <div>
          <dt>{es ? 'Importe comprometido' : 'Total pledged'}</dt>
          <dd>{money(results.pledgedCents)}</dd>
        </div>
        <div>
          <dt>{es ? 'Donaciones brutas liquidadas' : 'Gross donations settled'}</dt>
          <dd>{money(results.settledCents)}</dd>
        </div>
        {results.pledges > 0 && (
          <div>
            <dt>{es ? 'Compromisos liquidados' : 'Pledges settled'}</dt>
            <dd>
              {results.settledPledges.toLocaleString(locale)} /{' '}
              {results.pledges.toLocaleString(locale)} ·{' '}
              {percent[locale].format(results.settledPledges / results.pledges)}
            </dd>
          </div>
        )}
      </dl>
      <p className='muted'>
        {es
          ? 'Cada persona cuenta una vez entre todas las peticiones. Las donaciones se muestran antes de comisiones y reembolsos.'
          : 'Each supporter counts once across petitions. Donations are shown before fees and refunds.'}
      </p>
      {results.pledges > 0 && (
        <Breakdown
          results={results}
          locale={locale}
          path={props.path}
          charity={props.charity}
          cursor={props.cursor}
        />
      )}
    </section>
  )
}
