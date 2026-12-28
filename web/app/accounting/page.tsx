import { paymentFields, reportUrl } from './report'
import Link from 'next/link'
import { allPledges, petitionLedger } from '../../lib/api/server/accounting'
import { accountState } from '../../lib/api/server/account'
import { More } from '../feed'
import { postCopy } from '../post-copy'
import { formatUSD } from '../money'
import { href, language, words, type Locale, type SearchPage } from '../words'

export const dynamic = 'force-dynamic'

const labels = {
  en: {
    title: 'Public accounting',
    back: 'All petitions',
    detail: 'Petition accounting',
    intro:
      'This test ledger shows donations received by Funraise and grants paid to charities in USD. Pledges count as donations only after settlement.',
    pendingCents: 'Pending',
    declinedCents: 'Declined',
    uncertainCents: 'Awaiting reconciliation',
    settledCents: 'Settled',
    feesCents: 'Fees',
    refundsCents: 'Refunds',
    disputesCents: 'Disputes',
    payoutsCents: 'Grants paid',
    balanceCents: 'Remaining balance',
    explanation:
      'The remaining balance is the settled amount less fees, refunds, disputes and grants paid.',
  },
  es: {
    title: 'Contabilidad pública',
    back: 'Todas las peticiones',
    detail: 'Cuentas de la petición',
    intro:
      'Este registro de prueba muestra las donaciones recibidas por Funraise y las subvenciones pagadas en USD. Solo se contabilizan como donaciones los cobros liquidados.',
    pendingCents: 'Pendiente',
    declinedCents: 'Rechazado',
    uncertainCents: 'Por conciliar',
    settledCents: 'Liquidado',
    feesCents: 'Comisiones',
    refundsCents: 'Reembolsos',
    disputesCents: 'Disputas',
    payoutsCents: 'Subvenciones pagadas',
    balanceCents: 'Saldo restante',
    explanation:
      'El saldo es el importe liquidado menos las comisiones, reembolsos, disputas y subvenciones pagadas.',
  },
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
            <h2>{payment.charityName}</h2>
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
    </div>
  )
}

export default async function Page({ searchParams }: SearchPage) {
  const query = await searchParams
  const locale = language(query)
  if (query.id)
    return (
      <Detail
        id={query.id}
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
      {page.petitions.length === 0 && <p>{words[locale].empty}</p>}
      {page.petitions.map(post => (
        <Link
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
