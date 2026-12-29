'use client'
import { useState, useTransition } from 'react'
import { calendar } from '../app/dates'
import { formatUSD } from '../app/money'
import { Button } from './ui/button'
import type { Receipt } from './receipt-pdf'

export function ReceiptDownload(receipt: Receipt) {
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function download() {
    start(async () => {
      setFailed(false)
      try {
        const { receiptPdf } = await import('./receipt-pdf')
        const link = document.createElement('a')
        link.href = await receiptPdf(receipt)
        link.download = `funraise-${receipt.reference}.pdf`
        link.click()
      } catch {
        setFailed(true)
      }
    })
  }
  const { es, charity, amount, refunded, at, reference } = receipt
  const locale = es ? 'es' : 'en'
  const money = formatUSD(locale)
  return (
    <details className='receipt'>
      <summary data-pw='payment-receipt'>{es ? 'Recibo de pago' : 'Payment receipt'}</summary>
      <p>
        {es ? 'Pago de prueba sin validez fiscal.' : 'Sandbox payment. This is not a tax receipt.'}
      </p>
      <p>
        {charity} · {money(amount)} USD · {calendar[locale].day.format(new Date(at))}
      </p>
      {refunded !== '0' && (
        <p>
          {es ? 'Reembolsado' : 'Refunded'} · {money(refunded)} USD
        </p>
      )}
      <small>
        {es ? 'Referencia' : 'Reference'} · {reference}
      </small>
      <Button
        className='compact quiet'
        busy={pending}
        data-pw='receipt-pdf'
        onClick={download}
        label={receipt.es ? 'Descargar recibo en PDF' : 'Download receipt PDF'}
      />
      {failed && (
        <p role='alert'>{receipt.es ? 'No se pudo crear el PDF.' : 'Could not create the PDF.'}</p>
      )}
    </details>
  )
}
