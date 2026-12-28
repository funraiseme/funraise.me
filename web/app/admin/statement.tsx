'use client'

import { useState, useTransition, type SubmitEvent } from 'react'
import { TextButton } from '../../components/text-button'
import { clientApi } from '../../lib/api/client/instance'
import { formatUSD } from '../money'

const issues = {
  missing: ['Missing from ledger', 'Falta en el libro contable'],
  unexpected: ['Missing from statement', 'Falta en el extracto'],
  amount: ['Amount differs', 'Importe distinto'],
  kind: ['Movement type differs', 'Tipo de movimiento distinto'],
  beneficiary: ['Charity differs', 'Organización distinta'],
}
type Item = { kind: string; charityId: string; usdCents: string | number }
type Comparison = {
  matched: number
  discrepancies: {
    eventReference: string
    issues: (keyof typeof issues)[]
    statement: Item | null
    ledger: Item | null
  }[]
}

export function Statement({ es }: { es: boolean }) {
  const [busy, start] = useTransition()
  const [result, setResult] = useState<Comparison | null>(null)
  const [error, setError] = useState(false)
  const money = formatUSD(es ? 'es' : 'en')
  const line = (item: Item | null) =>
    item ? `${money(String(item.usdCents))} · ${item.kind} · ${item.charityId}` : '—'
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setError(false)
    setResult(null)
    start(async () => {
      try {
        const input = data.get('entries')
        if (typeof input !== 'string') throw new Error('Missing statement')
        const entries: unknown = JSON.parse(input)
        if (!Array.isArray(entries) || entries.length > 250) throw new Error('Invalid statement')
        setResult(
          await clientApi.post<Comparison>('/api/v1/admin/payments/statement', {
            petitionId: data.get('petition'),
            entries,
          }),
        )
      } catch {
        setError(true)
      }
    })
  }
  return (
    <details className='card'>
      <summary data-pw='statement-toggle'>{es ? 'Comparar extracto' : 'Compare statement'}</summary>
      <form
        method='post'
        className='stack'
        autoComplete='off'
        onSubmit={submit}
        onChange={() => setResult(null)}
      >
        <label>
          {es ? 'ID de petición' : 'Petition ID'}
          <input
            required
            data-pw='statement-petition'
            name='petition'
            maxLength={36}
            disabled={busy}
          />
        </label>
        <label>
          {es ? 'Movimientos en JSON' : 'Statement entries as JSON'}
          <textarea
            data-pw='statement-entries'
            required
            name='entries'
            maxLength={100000}
            rows={5}
            spellCheck={false}
            disabled={busy}
          />
        </label>
        <small>
          {es
            ? 'Incluye todos los movimientos de la petición, hasta 250. Omite datos personales y bancarios. Solo lectura.'
            : 'Include all movements for this petition, up to 250. Omit personal and banking details. Read only.'}
        </small>
        <small>
          {es ? 'Ejemplo' : 'Example'} ·{' '}
          <code>
            {
              '[{"eventReference":"settlement:abc","kind":"settlement","charityId":"…","usdCents":500}]'
            }
          </code>
        </small>
        <TextButton
          data-pw='statement-compare'
          className='compact'
          label={es ? 'Comparar' : 'Compare'}
          busy={busy}
        />
      </form>
      {error && (
        <p role='alert'>
          {es
            ? 'Comprueba la petición, el formato y el límite de 250 movimientos.'
            : 'Check the petition, format and 250-entry limit.'}
        </p>
      )}
      {result && (
        <section data-pw='statement-result'>
          <p role={result.discrepancies.length ? 'alert' : 'status'}>
            {es ? 'Coincidencias' : 'Matched'} · {result.matched} ·{' '}
            {es ? 'Diferencias' : 'Discrepancies'} · {result.discrepancies.length}
          </p>
          {result.discrepancies.map(row => (
            <div
              className='stack'
              key={row.eventReference}
            >
              <strong>
                {row.eventReference} ·{' '}
                {row.issues.map(issue => issues[issue][es ? 1 : 0]).join(', ')}
              </strong>
              <small>
                {es ? 'Extracto' : 'Statement'} · {line(row.statement)}
              </small>
              <small>
                {es ? 'Libro contable' : 'Ledger'} · {line(row.ledger)}
              </small>
            </div>
          ))}
        </section>
      )}
    </details>
  )
}
