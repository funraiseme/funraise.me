'use client'

import { useState, useTransition } from 'react'
import { annualReport } from '../lib/api/client/annual'
import { ledgerCsv } from './ledger-csv'
import { Button } from './ui/button'

export function AnnualReport({ es, petitionId }: { es: boolean; petitionId?: string }) {
  const [busy, start] = useTransition()
  const [year, setYear] = useState(() => new Date().toISOString().slice(0, 4))
  const [result, setResult] = useState<Awaited<ReturnType<typeof annualReport>> | null>()
  const title = petitionId
    ? es
      ? 'Conciliación anual de subvenciones'
      : 'Annual grant reconciliation'
    : es
      ? 'Mi resumen anual de pagos'
      : 'My annual payment statement'
  function prepare() {
    setResult(undefined)
    start(async () => {
      try {
        setResult(await annualReport(year, petitionId))
      } catch {
        setResult(null)
      }
    })
  }
  return (
    <details className='panel'>
      <summary data-pw='annual-open'>{title}</summary>
      <p>
        {petitionId
          ? es
            ? 'Saldos iniciales y finales por organización, incluidos cobros, comisiones, reembolsos, disputas y subvenciones pagadas.'
            : 'Opening and closing balances per charity, including settlements, fees, refunds, disputes and grants paid.'
          : es
            ? 'Cobros liquidados y reembolsos por mes de registro. No se incluyen los compromisos pendientes.'
            : 'Settled payments and refunds by month recorded. Uncollected pledges are excluded.'}
      </p>
      <p className='muted'>
        {es
          ? 'Informe de prueba sin validez fiscal. El año en curso está incompleto.'
          : 'Test ledger only. This is not a tax receipt. The current year is incomplete.'}
      </p>
      <form
        className='row'
        onSubmit={event => {
          event.preventDefault()
          prepare()
        }}
      >
        <label>
          {es ? 'Año (UTC)' : 'Year (UTC)'}
          <input
            data-pw='annual-year'
            type='number'
            min='1000'
            max='9999'
            required
            value={year}
            disabled={busy}
            onChange={event => {
              setResult(undefined)
              setYear(event.currentTarget.value)
            }}
          />
        </label>
        <Button
          data-pw='annual-create'
          busy={busy}
          label={es ? 'Preparar informe' : 'Prepare report'}
        />
      </form>
      {result === null && (
        <p role='alert'>
          {es
            ? 'No se pudo preparar el informe. Revisa el año e inténtalo de nuevo.'
            : 'Unable to prepare the report. Check the year and try again.'}
        </p>
      )}
      {result && (
        <a
          data-pw='annual-download'
          className='quiet'
          href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(result, null, 2))}`}
          download={`funraise-${petitionId ? `grants-${petitionId}` : 'payments'}-${year}.json`}
        >
          {`${es ? 'Descargar' : 'Download'} · ${year} (JSON)`}
        </a>
      )}
      {result?.scope === 'grants' && (
        <a
          className='quiet'
          data-pw='annual-csv'
          download={`funraise-grants-${result.petitionId}-${year}.csv`}
          href={ledgerCsv(
            { petitionId: result.petitionId, year, timeZone: 'UTC', inProgress: result.inProgress },
            [
              'charityId',
              'charityName',
              'openingCents',
              'settledCents',
              'feesCents',
              'refundsCents',
              'disputesCents',
              'payoutsCents',
              'closingCents',
            ],
            result.charities,
          )}
        >
          {`${es ? 'Descargar' : 'Download'} · ${year} (CSV)`}
        </a>
      )}
    </details>
  )
}
