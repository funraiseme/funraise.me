import Link from 'next/link'
import { type allPledges, monthLedger } from '../../lib/api/server/accounting'
import { TextButton } from '../../components/text-button'
import { formatUSD } from '../money'
import { href, type Locale } from '../words'
import { labels } from './labels'

const movements = [
  'settledCents',
  'feesCents',
  'refundsCents',
  'disputesCents',
  'payoutsCents',
] as const
const monthlyFields = [
  'newPledgesCents',
  'canceledPledgesCents',
  ...movements,
  'netChangeCents',
] as const
const lifetimeFields = ['pledgedCents', ...movements, 'balanceCents'] as const
type Summary = Awaited<ReturnType<typeof allPledges>>['accounting']

function downloadUrl<T extends string>(
  fields: readonly T[],
  totals: Record<T, string>,
  period: string,
  inProgress: boolean,
) {
  const data = {
    scope: 'allPetitions',
    currency: 'USD',
    testLedger: true,
    period,
    timeZone: 'UTC',
    inProgress,
    totals: Object.fromEntries(fields.map(key => [key, totals[key]])),
  }
  return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data, null, 2))}`
}

export function GlobalDownload({ locale, totals }: { locale: Locale; totals: Summary }) {
  return (
    <a
      data-pw='global-report'
      className='quiet'
      download='funraise-all.json'
      href={downloadUrl(lifetimeFields, totals, 'lifetime', true)}
    >
      {locale === 'es' ? 'Descargar totales históricos (JSON)' : 'Download all-time totals (JSON)'}
    </a>
  )
}

export function MonthPicker({
  locale,
  month,
  current,
}: {
  locale: Locale
  month?: string
  current: string
}) {
  return (
    <form
      method='get'
      action='/accounting'
      className='panel stack'
    >
      {locale === 'es' && (
        <input
          type='hidden'
          name='lang'
          value='es'
        />
      )}
      <label>
        {locale === 'es' ? 'Mes del informe (UTC, AAAA-MM)' : 'Report month (UTC, YYYY-MM)'}
        <input
          data-pw='report-month'
          name='month'
          type='month'
          pattern='[0-9]{4}-(0[1-9]|1[0-2])'
          required
          max={current}
          defaultValue={month ?? current}
        />
      </label>
      <TextButton
        data-pw='view-month'
        label={locale === 'es' ? 'Ver informe mensual' : 'View monthly report'}
      />
    </form>
  )
}

export async function MonthlyReport({ locale, month }: { locale: Locale; month: string }) {
  const report = await monthLedger(month)
  const es = locale === 'es'
  const text = {
    ...labels[locale],
    newPledgesCents: es ? 'Nuevos compromisos' : 'New pledges',
    canceledPledgesCents: es ? 'Compromisos cancelados' : 'Canceled pledges',
    netChangeCents: es ? 'Cambio neto del saldo' : 'Net balance change',
  }
  const money = formatUSD(locale)
  return (
    <div
      lang={locale}
      className='stack narrow'
    >
      <Link
        prefetch={false}
        data-pw='global-accounts'
        href={href('/accounting', locale)}
      >
        ← {text.back}
      </Link>
      <h1 className='page-title'>
        {es ? 'Informe mensual' : 'Monthly report'} · {month} UTC
      </h1>
      {report.inProgress && <strong>{es ? 'Mes en curso' : 'Month in progress'}</strong>}
      <p>{text.intro}</p>
      <p>
        {es
          ? 'Todas las peticiones. Cada movimiento se incluye en el mes de su registro. El cambio neto excluye los compromisos y sus cancelaciones.'
          : 'All petitions. Each movement counts in the month it was recorded. Net balance change excludes pledges and cancellations.'}
      </p>
      <dl className='panel ledger'>
        {monthlyFields.map(field => (
          <div key={field}>
            <dt>{text[field]}</dt>
            <dd>{money(report.totals[field])}</dd>
          </div>
        ))}
      </dl>
      <a
        className='quiet'
        data-pw='download-month'
        download={`funraise-${month}.json`}
        href={downloadUrl(monthlyFields, report.totals, month, report.inProgress)}
      >
        {es ? 'Descargar informe mensual (JSON)' : 'Download monthly report (JSON)'}
      </a>
      <MonthPicker
        locale={locale}
        month={month}
        current={report.currentMonth}
      />
    </div>
  )
}
