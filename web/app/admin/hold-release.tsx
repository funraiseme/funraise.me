'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { Button } from '../../components/ui/button'
import { clientApi } from '../../lib/api/client/instance'
import type { Charge } from '../../lib/api/server/admin'
import { formatUSD } from '../money'

const refundReasons = {
  sale: ['Sale mismatch', 'Discrepancia en la venta'],
  credits: ['Refund mismatch', 'Discrepancia en los reembolsos'],
  ledger: ['Ledger mismatch', 'Discrepancia en la contabilidad'],
}

type Props = {
  es: boolean
  chargeId: string
  review:
    | NonNullable<Charge['disputeReview']>
    | {
        reason: NonNullable<Charge['refundReview']>
        request: Charge['refundRequest']
      }
  own: boolean
}

function ReviewDetails({ es, review }: Pick<Props, 'es' | 'review'>) {
  return 'reason' in review ? (
    <>
      <p>{refundReasons[review.reason][es ? 1 : 0]}</p>
      {review.request && (
        <p data-pw='verified-refunds'>
          {es ? 'Total de reembolsos verificados' : 'Verified refund total'} ·{' '}
          {formatUSD(es ? 'es' : 'en')(review.request.refundCents)}
        </p>
      )}
      <small>
        {es
          ? 'Compara los reembolsos del procesador con la contabilidad. Al aprobar, se verifican de nuevo y se registran los reembolsos liquidados que faltan. No se envía dinero.'
          : 'Compare processor refunds with the ledger. Approval rechecks the evidence and records missing settled refunds. It never initiates a refund.'}
      </small>
    </>
  ) : review.clear ? (
    <small>
      {es
        ? 'El procesador ya no indica disputas. Verifica el caso y registra los débitos confirmados antes de levantar la retención. Esta acción no transfiere dinero.'
        : 'The processor now reports no disputes. Verify the case and record any confirmed debits before releasing the hold. Release does not move money.'}
    </small>
  ) : review.request ? (
    <p>
      {es
        ? 'La información de la disputa cambió. Cancela esta solicitud y vuelve a verificar el caso.'
        : 'The dispute evidence changed. Cancel this request and verify the case again.'}
    </p>
  ) : (
    <p>
      {es
        ? 'Espera a que el procesador confirme que no hay disputas.'
        : 'Wait for the processor to confirm there are no disputes.'}
    </p>
  )
}

export function HoldRelease({ es, chargeId, review, own }: Props) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const { request } = review
  const refund = 'reason' in review
  const clear = refund || review.clear
  const title = (
    refund ? ['Refund hold', 'Retención por reembolso'] : ['Dispute hold', 'Retención por disputa']
  )[es ? 1 : 0]

  function save(
    change:
      | { verificationReference: FormDataEntryValue | null }
      | { requestId: string; action: 'approve' | 'cancel' },
  ) {
    if (busy) return
    setFailed(false)
    start(async () => {
      try {
        if (refund) {
          await clientApi.post(
            `/api/v1/admin/payments/${encodeURIComponent(chargeId)}/refunds`,
            change,
          )
        } else {
          await clientApi.post(`/api/v1/admin/payments/${encodeURIComponent(chargeId)}/disputes`, {
            reviewId: review.id,
            ...change,
          })
        }
      } catch {
        setFailed(true)
      }
      start(() => router.refresh())
    })
  }

  function propose(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    save({ verificationReference: new FormData(event.currentTarget).get('verification') })
  }

  return (
    <section
      className='stack'
      aria-label={title}
    >
      <strong>{title}</strong>
      <ReviewDetails
        review={review}
        es={es}
      />
      {request ? (
        <>
          <p>
            {es ? 'Referencia de verificación' : 'Verification reference'} ·{' '}
            <code data-pw='release-reference'>{request.verificationReference}</code>
          </p>
          {request.stale && (
            <p>
              {es
                ? 'Los permisos cambiaron. Cancela la solicitud y vuelve a verificar el caso.'
                : 'Permissions changed. Cancel this request and verify the case again.'}
            </p>
          )}
          {!request.stale && own && clear && (
            <small>
              {es
                ? 'Otro administrador debe aprobar la solicitud.'
                : 'Another administrator must approve this request.'}
            </small>
          )}
          <div className='row'>
            {!request.stale && clear && !own && (
              <Button
                data-pw='release-approve'
                type='button'
                className='compact'
                label={es ? 'Aprobar el levantamiento' : 'Approve release'}
                busy={busy}
                onClick={() => save({ requestId: request.id, action: 'approve' })}
              />
            )}
            <Button
              data-pw='release-cancel'
              type='button'
              className='compact quiet'
              label={es ? 'Cancelar solicitud' : 'Cancel release request'}
              busy={busy}
              onClick={() => save({ requestId: request.id, action: 'cancel' })}
            />
          </div>
        </>
      ) : (
        clear && (
          <form
            method='post'
            autoComplete='off'
            className='stack'
            onSubmit={propose}
          >
            <label>
              {es ? 'Referencia privada de verificación' : 'Private verification reference'}
              <input
                data-pw='release-verification'
                name='verification'
                required
                maxLength={128}
                pattern='[a-zA-Z0-9][a-zA-Z0-9:._\-]{0,127}'
              />
            </label>
            <small>
              {es
                ? 'Usa solo el ID del expediente. No incluyas datos personales ni de pago.'
                : 'Enter only the case record ID. Omit personal and payment details.'}
            </small>
            <Button
              data-pw='release-request'
              className='compact'
              label={es ? 'Solicitar el levantamiento de la retención' : 'Request hold release'}
              busy={busy}
            />
          </form>
        )
      )}
      {failed && (
        <p role='alert'>
          {es
            ? 'Comprueba los datos del procesador, la contabilidad y tus permisos. Si los datos cambiaron, cancela la solicitud y vuelve a verificar el caso.'
            : 'Check processor evidence, ledger entries and permissions. If the evidence changed, cancel the request and verify the case again.'}
        </p>
      )}
    </section>
  )
}
