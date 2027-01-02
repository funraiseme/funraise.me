'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { Button } from '../../components/ui/button'
import { clientApi } from '../../lib/api/client/instance'

type Props = { grantId: string; es: boolean }
type RecordDetails = { reference: string; reason: string }

export function GrantRelease({
  chargeId,
  grantId,
  reference,
  es,
}: Props & { chargeId: string; reference: string }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [error, setError] = useState('')

  function release(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const file = data.get('evidence')
    const input = data.get('reason')
    const reason = typeof input === 'string' ? input.trim() : ''
    const outcome = data.get('outcome')
    if (
      !reason ||
      outcome !== 'confirmed_unpaid' ||
      !(file instanceof File) ||
      !file.size ||
      file.size > 1024 * 1024
    ) {
      setError(
        es
          ? 'Indica el motivo, adjunta un PDF de hasta 1 MiB y confirma el resultado.'
          : 'Enter a reason, attach a PDF up to 1 MiB and confirm the outcome.',
      )
      return
    }
    setError('')
    start(async () => {
      try {
        const evidence = new Uint8Array(await file.arrayBuffer()).toBase64()
        await clientApi.post(
          `/api/v1/admin/payments/${encodeURIComponent(chargeId)}/grants/${encodeURIComponent(grantId)}`,
          { action: 'release', reference, reason, outcome, evidence },
        )
        start(() => router.refresh())
      } catch {
        setError(
          es
            ? 'Liberación sin confirmar. Revisa el estado de la transferencia y el PDF antes de reintentar.'
            : 'Release not confirmed. Check the transfer status and PDF before retrying.',
        )
      }
    })
  }

  return (
    <details>
      <summary data-pw='grant-release-open'>
        {es ? 'Liberar una transferencia sin pago' : 'Release an unpaid transfer'}
      </summary>
      <form
        className='stack'
        method='post'
        autoComplete='off'
        onSubmit={release}
      >
        <p>
          {es
            ? 'Si el pago sigue pendiente o hay dudas, mantén la reserva. Liberarla cierra la solicitud sin registrar un pago. El motivo y el PDF se guardan de forma permanente en la auditoría privada.'
            : 'If payment is pending or uncertain, keep the reservation. Releasing it closes the request without recording a payout. The reason and PDF become permanent private audit records.'}
        </p>
        <label>
          {es ? 'Motivo de la liberación' : 'Reason for release'}
          <textarea
            data-pw='grant-release-reason'
            name='reason'
            maxLength={500}
            required
          />
        </label>
        <label>
          {es
            ? 'Confirmación bancaria sin datos sensibles (PDF de hasta 1 MiB)'
            : 'Bank confirmation with sensitive details redacted (PDF up to 1 MiB)'}
          <input
            data-pw='grant-release-file'
            type='file'
            name='evidence'
            accept='application/pdf,.pdf'
            required
          />
        </label>
        <label>
          <input
            data-pw='grant-release-confirm'
            type='checkbox'
            name='outcome'
            value='confirmed_unpaid'
            required
          />{' '}
          {es
            ? 'El banco confirmó que no se movió dinero para la referencia'
            : 'The bank confirmed no money moved for reference'}{' '}
          <code>{reference}</code>.
        </label>
        <Button
          data-pw='grant-release-submit'
          className='compact quiet'
          busy={busy}
          label={es ? 'Liberar reserva sin pago' : 'Release reservation without payout'}
        />
        {error && <p role='alert'>{error}</p>}
      </form>
    </details>
  )
}

export function GrantReleaseRecord({ grantId, es }: Props) {
  const [busy, start] = useTransition()
  const [error, setError] = useState(false)
  const [details, setDetails] = useState<RecordDetails>()

  function download() {
    if (busy) return
    setError(false)
    start(async () => {
      try {
        const { release } = await clientApi.get<{ release: RecordDetails & { evidence: string } }>(
          `/api/v1/admin/grants/${encodeURIComponent(grantId)}/release`,
        )
        const bytes = Uint8Array.fromBase64(release.evidence)
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        try {
          const link = document.createElement('a')
          link.download = `funraise-grant-${grantId}.pdf`
          link.href = url
          link.click()
        } finally {
          URL.revokeObjectURL(url)
        }
        setDetails({ reference: release.reference, reason: release.reason })
      } catch {
        setError(true)
      }
    })
  }

  return (
    <>
      {details && (
        <>
          <small>
            {es ? 'Referencia' : 'Reference'} · {details.reference}
          </small>
          <p>
            {es ? 'Motivo' : 'Reason'} · {details.reason}
          </p>
        </>
      )}
      <Button
        data-pw='grant-evidence-download'
        className='compact quiet'
        type='button'
        onClick={download}
        busy={busy}
        label={
          es
            ? 'Ver motivo y descargar confirmación bancaria (PDF)'
            : 'View reason and download bank confirmation (PDF)'
        }
      />
      {error && (
        <p role='alert'>
          {es ? 'No se pudo descargar la confirmación.' : 'Could not download the confirmation.'}
        </p>
      )}
    </>
  )
}
