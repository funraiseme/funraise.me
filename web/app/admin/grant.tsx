'use client'

import { grantLabels } from './grant-labels'
import { ApiError } from '@vouchington/api-client'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { TextButton } from '../../components/text-button'
import { clientApi } from '../../lib/api/client/instance'
import type { Charge } from '../../lib/api/server/admin'
import { formatUSD, parseCents } from '../money'

type Props = Pick<Charge, 'availableCents' | 'grant'> & {
  chargeId: string
  es: boolean
  own: boolean
  held: boolean
}

export function Grant({ chargeId, es, grant, own, held, availableCents }: Props) {
  const locale = es ? 'es' : 'en'
  const money = formatUSD(locale)
  const labels = grantLabels[locale]
  const router = useRouter()
  const [busy, start] = useTransition()
  const [error, setError] = useState('')
  const insufficient = BigInt(availableCents) < BigInt(grant?.cents ?? '1')
  const eligible = !held && !insufficient

  function save(change: () => Promise<unknown>) {
    if (busy) return
    setError('')
    start(async () => {
      try {
        await change()
      } catch (err) {
        setError(
          err instanceof ApiError && [403, 409, 422].includes(err.status)
            ? labels.invalid
            : labels.retry,
        )
      }
      start(() => router.refresh())
    })
  }

  function request(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const usdCents = parseCents(data.get('amount'))
    if (!usdCents || BigInt(usdCents) > BigInt(availableCents)) {
      setError(
        es
          ? 'Indica un importe positivo dentro del saldo disponible.'
          : 'Enter a positive amount within the available balance.',
      )
      return
    }
    const verificationReference = data.get('verification')
    save(() =>
      clientApi.post(`/api/v1/admin/payments/${encodeURIComponent(chargeId)}/grants`, {
        usdCents,
        verificationReference,
      }),
    )
  }

  function decide(action: 'approve' | 'cancel') {
    if (!grant) return
    save(() =>
      clientApi.post(
        `/api/v1/admin/payments/${encodeURIComponent(chargeId)}/grants/${encodeURIComponent(grant.id)}`,
        { action },
      ),
    )
  }

  return (
    <section className='stack'>
      <strong>
        {labels.balance} · {money(availableCents)}
      </strong>
      {held && (
        <p>
          {es
            ? 'En pausa hasta verificar la organización y resolver las revisiones de pago.'
            : 'On hold until charity verification and payment review are complete.'}
        </p>
      )}
      {grant ? (
        <>
          <p>
            {grant.approved ? (
              <strong data-pw='grant-approved'>
                {es ? 'Subvención aprobada' : 'Grant approved'}
              </strong>
            ) : es ? (
              'Subvención solicitada'
            ) : (
              'Grant requested'
            )}{' '}
            · {money(grant.cents)}
          </p>
          <small>
            {es ? 'ID de subvención' : 'Grant ID'} · <code data-pw='grant-id'>{grant.id}</code>
          </small>
          <small>
            {es ? 'Verificación bancaria' : 'Bank verification'} ·{' '}
            <code>{grant.verificationReference}</code>
          </small>
          {insufficient && (
            <p>
              {es
                ? 'Saldo insuficiente. Revisa la solicitud.'
                : 'Insufficient funds. Review the request.'}
            </p>
          )}
          {!grant.approved && own && (
            <p>
              {es
                ? 'Otro administrador debe aprobar la solicitud.'
                : 'Another administrator must approve this request.'}
            </p>
          )}
          <small>
            {es
              ? 'La aprobación no transfiere dinero. Registra el pago por separado con el ID de subvención.'
              : 'Approval does not transfer funds. Record the payment separately using the grant ID.'}
          </small>
          <div className='row'>
            {!grant.approved && !own && eligible && (
              <TextButton
                data-pw='grant-approve'
                type='button'
                className='compact'
                label={labels.approve}
                busy={busy}
                onClick={() => decide('approve')}
              />
            )}
            <TextButton
              data-pw='grant-cancel'
              type='button'
              className='compact quiet'
              label={labels.cancel}
              busy={busy}
              onClick={() => decide('cancel')}
            />
          </div>
        </>
      ) : (
        eligible && (
          <form
            method='post'
            autoComplete='off'
            className='stack'
            onSubmit={request}
          >
            <label>
              {es ? 'Importe de la subvención (USD)' : 'Grant amount (USD)'}
              <input
                data-pw='grant-amount'
                name='amount'
                inputMode='decimal'
                required
              />
            </label>
            <label>
              {es
                ? 'Referencia de verificación de la organización y su cuenta bancaria'
                : 'Charity and bank verification reference'}
              <input
                data-pw='grant-verification'
                name='verification'
                required
                maxLength={128}
                pattern='[a-zA-Z0-9][a-zA-Z0-9:._\-]{0,127}'
              />
            </label>
            <small>
              {es
                ? 'Usa solo el ID del registro privado. Nunca incluyas datos bancarios.'
                : 'Use only the private record ID. Never enter bank details.'}
            </small>
            <TextButton
              data-pw='grant-request'
              className='compact'
              label={labels.request}
              busy={busy}
            />
          </form>
        )
      )}
      {error && <p role='alert'>{error}</p>}
    </section>
  )
}
