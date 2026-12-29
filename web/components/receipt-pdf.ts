import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { formatUSD } from '../app/money'
import { calendar } from '../app/dates'

export type Receipt = {
  es: boolean
  charity: string
  amount: string
  refunded: string
  reference: string
  at: string
}

export async function receiptPdf({ es, charity, amount, refunded, reference, at }: Receipt) {
  const locale = es ? 'es' : 'en'
  const title = es ? 'Recibo de pago' : 'Payment receipt'
  const money = formatUSD(locale)
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setLanguage(locale)
  const page = doc.addPage([612, 792])
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.08, 0.13, 0.21)
  const teal = rgb(0.02, 0.39, 0.35)
  function text(value: string, y: number, size = 13, strong = false) {
    page.drawText(value, {
      x: 52,
      y,
      size,
      font: strong ? bold : regular,
      color: strong ? teal : ink,
    })
  }
  text('funraise.me', 726, 18, true)
  text(title, 658, 31)
  text(
    es ? 'Pago de prueba sin validez fiscal.' : 'Sandbox payment. This is not a tax receipt.',
    625,
  )
  page.drawLine({ start: { x: 52, y: 596 }, end: { x: 560, y: 596 }, color: teal, thickness: 1 })
  text(es ? 'Organización beneficiaria' : 'Beneficiary', 552, 12, true)
  // Render arbitrary names with the browser's Unicode font fallback.
  const canvas = document.createElement('canvas')
  canvas.width = 1524
  canvas.height = 330
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.font = '48px sans-serif'
  ctx.fillStyle = '#142136'
  const lines = ['']
  for (const char of charity) {
    const last = lines.length - 1
    if (ctx.measureText(lines[last] + char).width > 1500) lines.push(char)
    else lines[last] += char
  }
  for (const [index, line] of lines.entries()) ctx.fillText(line, 0, 48 + index * 66)
  const image = await doc.embedPng(canvas.toDataURL())
  page.drawImage(image, { x: 52, y: 426, width: 508, height: 110 })
  text(es ? 'Fecha de liquidación (UTC)' : 'Settlement date (UTC)', 404, 12, true)
  text(calendar[locale].minute.format(new Date(at)).replaceAll(' ', ' '), 379)
  text(es ? 'Importe cobrado (USD)' : 'Collected amount (USD)', 340, 12, true)
  text(money(amount), 307, 21)
  text(es ? 'Reembolsado (USD)' : 'Refunded (USD)', 278, 12, true)
  text(money(refunded), 252, 16)
  text(es ? 'Referencia' : 'Reference', 198, 12, true)
  text(reference, 172, 12)
  return doc.saveAsBase64({ dataUri: true })
}
