import Link from 'next/link'
import { paymentFields } from './report'
import { labels } from './labels'
import type { PetitionReport } from '../../lib/api/server/accounting'
import { calendar } from '../dates'
import { formatUSD } from '../money'
import { href, words, type Locale } from '../words'

function share(part: string, total: string, locale: Locale) {
  if (total === '0') return '—'
  const tenths = (BigInt(part) * 1000n) / BigInt(total)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  if (tenths === 0n && part !== '0') return `<${percent.format(0.001)}`
  return percent.format(Number(tenths) / 1000)
}

export function Allocation({
  charity,
  total,
  locale,
}: {
  charity: PetitionReport['charities'][number]
  total: string
  locale: Locale
}) {
  const money = formatUSD(locale)
  const text = labels[locale]
  return (
    <>
      <p>
        {locale === 'es' ? 'Compromisos' : 'Pledges'} · {charity.pledges.toLocaleString(locale)} ·{' '}
        {share(charity.pledgedCents, total, locale)}{' '}
        {locale === 'es' ? 'del importe comprometido' : 'of pledged dollars'}
      </p>
      <dl className='ledger'>
        <div>
          <dt>{words[locale].pledgeTotal}</dt>
          <dd>{money(charity.pledgedCents)}</dd>
        </div>
        {paymentFields.map(field => (
          <div key={field}>
            <dt>{text[field]}</dt>
            <dd>{money(charity[field])}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function Statement({
  id,
  status,
  locale,
}: {
  id: string
  status: PetitionReport['reconciliation']
  locale: Locale
}) {
  const es = locale === 'es'
  const outcomes = es
    ? ['Pendiente de comparación', 'Coincidencia', 'Discrepancia']
    : ['Awaiting comparison', 'Matched', 'Discrepancy']
  const date = calendar[locale].minute
  return (
    <section className='panel stack'>
      <h2>{es ? 'Conciliación del extracto' : 'Statement reconciliation'}</h2>
      {status ? (
        <>
          <p>
            {es ? 'Último resultado registrado' : 'Last recorded result'} ·{' '}
            <b>{outcomes[status.mismatch === null ? 0 : status.mismatch ? 2 : 1]}</b> ·{' '}
            {date.format(new Date(status.recordedAt))} UTC
          </p>
          <p>
            {es ? 'Extracto al' : 'Statement as of'} {date.format(new Date(status.sourceAt))} UTC
            {status.stale && (es ? ' · Hace más de 24 horas' : ' · Over 24 hours old')}
          </p>
        </>
      ) : (
        <p>{es ? 'No hay extracto registrado.' : 'No statement on file.'}</p>
      )}
      <Link
        data-pw='statement-history'
        prefetch={false}
        href={href('/accounting', locale, { id, view: 'history' })}
      >
        {es ? 'Ver historial de conciliación' : 'View reconciliation history'} →
      </Link>
    </section>
  )
}

export function PetitionActivity({
  id,
  ledger,
  locale,
}: {
  id: string
  ledger: PetitionReport
  locale: Locale
}) {
  const { supporters, pledges, settled, withdrawn, withdrawnCents } = ledger.activity
  const money = formatUSD(locale)
  const es = locale === 'es'
  return (
    <>
      <div className='summary-total'>
        {words[locale].pledgeTotal} <b>{money(ledger.pledgedCents)}</b>
      </div>
      <section className='panel stack'>
        <h2>{es ? 'Actividad de la petición' : 'Petition activity'}</h2>
        <dl className='ledger'>
          <div>
            <dt>{es ? 'Personas que apoyan' : 'Distinct supporters'}</dt>
            <dd>{supporters.toLocaleString(locale)}</dd>
          </div>
          <div>
            <dt>{es ? 'Compromisos vigentes' : 'Current pledges'}</dt>
            <dd>{pledges.toLocaleString(locale)}</dd>
          </div>
          <div>
            <dt>{es ? 'Compromisos liquidados' : 'Settled pledges'}</dt>
            <dd>
              {settled.toLocaleString(locale)} · {share(String(settled), String(pledges), locale)}
            </dd>
          </div>
          <div>
            <dt>{es ? 'Compromisos cancelados o sustituidos' : 'Canceled or replaced pledges'}</dt>
            <dd>
              {withdrawn.toLocaleString(locale)} · {money(withdrawnCents)}
            </dd>
          </div>
        </dl>
        <p>
          {es
            ? 'Cada persona cuenta una sola vez entre todas las organizaciones. Al editar un compromiso se sustituye el anterior.'
            : 'Each supporter counts once across all charities. Editing a pledge replaces the original.'}
        </p>
      </section>
      <Statement
        id={id}
        status={ledger.reconciliation}
        locale={locale}
      />
    </>
  )
}
