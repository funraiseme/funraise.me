import { downloadUrl } from './report'
import { ledgerCsv } from '../../components/ledger-csv'
import { More } from '../feed'
import Link from 'next/link'
import { type allPledges, monthLedger } from '../../lib/api/server/accounting'
import { MonthPicker } from './month-picker'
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

export function GlobalDownload({ locale, totals }: { locale: Locale; totals: Summary }) {
  return (
    <>
      <a
        data-pw='global-report'
        className='quiet'
        download='funraise-all.json'
        href={downloadUrl(lifetimeFields, totals, 'lifetime', true)}
      >
        {locale === 'es'
          ? 'Descargar totales históricos (JSON)'
          : 'Download all-time totals (JSON)'}
      </a>
      <a
        className='quiet'
        data-pw='global-csv'
        download='funraise-all.csv'
        href={ledgerCsv({ period: 'lifetime' }, lifetimeFields, [totals])}
      >
        {locale === 'es' ? 'Descargar totales históricos (CSV)' : 'Download all-time totals (CSV)'}
      </a>
    </>
  )
}

export async function MonthlyReport({
  locale,
  month,
  cursor,
}: {
  locale: Locale
  month: string
  cursor?: string
}) {
  const report = await monthLedger(month, cursor)
  const { balances } = report
  const period = { month, timeZone: 'UTC', inProgress: report.inProgress }
  const es = locale === 'es'
  const text = {
    ...labels[locale],
    openingCents: es ? 'Saldo inicial' : 'Opening balance',
    closingCents: es ? 'Saldo final' : 'Closing balance',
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
      <a
        className='quiet'
        data-pw='month-csv'
        download={`funraise-${month}.csv`}
        href={ledgerCsv(period, monthlyFields, [report.totals])}
      >
        {es ? 'Descargar informe mensual (CSV)' : 'Download monthly report (CSV)'}
      </a>
      <h2>{es ? 'Saldos por organización' : 'Balances by charity'}</h2>
      <p>
        {es
          ? 'Incluye organizaciones con movimientos anteriores al cierre del mes, aunque no haya actividad durante el mes.'
          : 'Includes charities with entries before month end, even if they had no activity this month.'}
      </p>
      <a
        className='quiet'
        data-pw='download-charity-balances'
        download={`funraise-charities-${month}${cursor ? `-${cursor}` : ''}.json`}
        href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(balances, null, 2))}`}
      >
        {es ? 'Descargar saldos de esta página (JSON)' : 'Download balances on this page (JSON)'}
      </a>
      <a
        className='quiet'
        data-pw='balances-csv'
        download={`funraise-charities-${month}${cursor ? `-${cursor}` : ''}.csv`}
        href={ledgerCsv(
          period,
          [
            'charityId',
            'charityName',
            'openingCents',
            ...movements,
            'netChangeCents',
            'closingCents',
          ],
          balances.charities,
        )}
      >
        {es ? 'Descargar saldos de esta página (CSV)' : 'Download balances on this page (CSV)'}
      </a>
      {balances.charities.length === 0 && <p>{es ? 'Sin saldos.' : 'No balances.'}</p>}
      {balances.charities.map(row => (
        <article
          className='panel stack'
          key={row.charityId}
        >
          <h3>
            <Link
              prefetch={false}
              href={href('/accounting', locale, { charity: row.charityId })}
            >
              {row.charityName}
            </Link>
          </h3>
          <dl className='ledger'>
            {(['openingCents', ...movements, 'netChangeCents', 'closingCents'] as const).map(
              field => (
                <div key={field}>
                  <dt>{text[field]}</dt>
                  <dd>{money(row[field])}</dd>
                </div>
              ),
            )}
          </dl>
        </article>
      ))}
      <More
        query={{ month }}
        path='/accounting'
        locale={locale}
        cursor={balances.nextCursor}
      />
      <MonthPicker
        locale={locale}
        month={month}
        current={report.currentMonth}
      />
    </div>
  )
}
