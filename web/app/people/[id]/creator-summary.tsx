import type { CreatorResults } from '../../../lib/api/server/discovery'
import { formatUSD } from '../../money'
import type { Locale } from '../../words'

const options = { style: 'percent', maximumFractionDigits: 1, roundingMode: 'floor' } as const
const percent = {
  en: new Intl.NumberFormat('en', options),
  es: new Intl.NumberFormat('es', options),
}

export function CreatorSummary({ results, locale }: { results: CreatorResults; locale: Locale }) {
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
      </dl>
      <p className='muted'>
        {es
          ? 'Cada persona cuenta una vez entre todas las peticiones. Las donaciones se muestran antes de comisiones y reembolsos.'
          : 'Each supporter counts once across petitions. Donations are shown before fees and refunds.'}
      </p>
    </section>
  )
}
