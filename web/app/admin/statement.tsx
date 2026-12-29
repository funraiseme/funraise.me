'use client'

import { useState, useTransition, type SubmitEvent } from 'react'
import { Button } from '../../components/ui/button'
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
  nextCursor?: string | null
  totalDiscrepancies?: number
  matched: number
  discrepancies: {
    eventReference: string
    chargeId: string | null
    sourceDigest: string | null
    issues: (keyof typeof issues)[]
    statement: Item | null
    ledger: Item | null
  }[]
}

const maxBytes = 3 * 1024 * 1024

async function readEntries(data: FormData) {
  const input = data.get('entries')
  const pasted = typeof input === 'string' ? input.trim() : ''
  const file = data.get('file')
  const uploaded = file instanceof File && file.name !== ''
  if (uploaded && (pasted || file.size > maxBytes)) throw new Error('Choose one source')
  const entries: unknown = JSON.parse(uploaded ? await file.text() : pasted)
  if (!Array.isArray(entries) || entries.length > 10_000) throw new Error('Invalid statement')
  return entries as unknown[]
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
    const cursor =
      event.nativeEvent.submitter?.getAttribute('name') === 'next' ? result?.nextCursor : undefined
    setError(false)
    setResult(null)
    start(async () => {
      try {
        const entries = await readEntries(data)
        setResult(
          await clientApi.post<Comparison>('/api/v1/admin/payments/statement', {
            petitionId: data.get('petition'),
            entries,
            cursor,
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
            name='entries'
            maxLength={maxBytes}
            rows={5}
            spellCheck={false}
            disabled={busy}
          />
        </label>
        <label>
          {es ? 'O selecciona un archivo JSON' : 'Or choose a JSON file'}
          <input
            type='file'
            name='file'
            data-pw='statement-file'
            accept='.json,application/json'
            disabled={busy}
          />
        </label>
        <small>
          {es
            ? 'Incluye todos los movimientos de la petición, hasta 10.000 (3 MiB). Omite datos personales y bancarios. Solo lectura.'
            : 'Include all movements for this petition, up to 10,000 (3 MiB). Omit personal and banking details. Read only.'}
        </small>
        <small>
          {es ? 'Ejemplo' : 'Example'} ·{' '}
          <code>
            {
              '[{"eventReference":"settlement:abc","kind":"settlement","charityId":"…","usdCents":500}]'
            }
          </code>
        </small>
        <Button
          data-pw='statement-compare'
          className='compact'
          label={es ? 'Comparar' : 'Compare'}
          busy={busy}
        />

        {error && (
          <p role='alert'>
            {es
              ? 'Comprueba la petición, el formato y los límites. Si el libro cambió, vuelve a comparar.'
              : 'Check the petition, format and limits. If the ledger changed, compare again.'}
          </p>
        )}
        {result && (
          <section data-pw='statement-result'>
            <p role={result.discrepancies.length ? 'alert' : 'status'}>
              {es ? 'Coincidencias' : 'Matched'} · {result.matched} ·{' '}
              {es ? 'Diferencias' : 'Discrepancies'} ·{' '}
              {result.totalDiscrepancies ?? result.discrepancies.length}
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
                {row.chargeId && (
                  <small>
                    {es ? 'ID del cobro' : 'Charge ID'} · <code>{row.chargeId}</code>
                  </small>
                )}
                {row.sourceDigest && (
                  <small>
                    {es ? 'SHA-256 del archivo original' : 'Original file SHA-256'} ·{' '}
                    <code>{row.sourceDigest}</code>
                  </small>
                )}
              </div>
            ))}
          </section>
        )}
        {result?.nextCursor && (
          <Button
            data-pw='statement-next'
            name='next'
            busy={busy}
            label={es ? 'Siguiente página' : 'Next page'}
          />
        )}
      </form>
    </details>
  )
}
