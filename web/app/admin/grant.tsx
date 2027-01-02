'use client'

import { GrantRelease } from './grant-release'
import { GrantActions } from './grant-actions'
import { grantLabels } from './grant-labels'
import { ApiError } from '@vouchington/api-client'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { Button } from '../../components/ui/button'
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
  const eligible = !held && !insufficient && !grant?.stale

  function save(change: () => Promise<unknown>, failure?: string) {
    if (busy) return
    setError('')
    start(async () => {
      try {
        await change()
      } catch (err) {
        setError(
          failure ??
            (err instanceof ApiError && [403, 409, 422].includes(err.status)
              ? labels.invalid
              : labels.retry),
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

  function decide(action: 'approve' | 'cancel' | 'start', reference?: string) {
    if (!grant) return
    save(
      () =>
        clientApi.post(
          `/api/v1/admin/payments/${encodeURIComponent(chargeId)}/grants/${encodeURIComponent(grant.id)}`,
          { action, reference },
        ),
      action === 'start' ? labels.unconfirmed : undefined,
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
            {grant.transferReference ? (
              <strong>{labels.pending}</strong>
            ) : grant.stale ? (
              labels.expired
            ) : grant.approved ? (
              <strong data-pw='grant-approved'>{labels.approved}</strong>
            ) : (
              labels.requested
            )}{' '}
            · {money(grant.cents)}
          </p>
          <small>
            {labels.identifier} · <code data-pw='grant-id'>{grant.id}</code>
          </small>
          <small>
            {labels.bank} · <code>{grant.verificationReference}</code>
          </small>
          {insufficient && (
            <p>
              {es
                ? 'Saldo insuficiente. Revisa la solicitud.'
                : 'Insufficient funds. Review the request.'}
            </p>
          )}
          {!grant.stale && !grant.approved && own && (
            <p>
              {es
                ? 'Otro administrador debe aprobar la solicitud.'
                : 'Another administrator must approve this request.'}
            </p>
          )}
          <GrantActions
            key={grant.id}
            grant={grant}
            locale={locale}
            eligible={eligible}
            busy={busy}
            own={own}
            decide={decide}
          />
          {grant.transferReference && (
            <GrantRelease
              key={`release-${grant.id}`}
              es={es}
              grantId={grant.id}
              chargeId={chargeId}
              reference={grant.transferReference}
            />
          )}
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
              {labels.amount}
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
            <Button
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
