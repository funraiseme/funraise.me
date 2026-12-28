'use client'

import { CardFields } from './card-fields'
import { TextButton } from '../../components/text-button'
import { useEffect, useState } from 'react'
import { openCardFields, saveCard } from '../../lib/api/client/account'

type Props = {
  es: boolean
  saved: boolean
  preview: boolean
  pending: boolean
  submit: (task: () => Promise<unknown>) => void
}

export function AccountCard({ es, saved, preview, pending, submit }: Props) {
  const [fields, setFields] = useState<Awaited<ReturnType<typeof openCardFields>>>()
  const [replacing, setReplacing] = useState(false)
  useEffect(() => {
    return () => {
      void fields?.teardown()
    }
  }, [fields])

  return (
    <>
      {saved && (
        <>
          <p data-pw='card-saved'>{es ? 'Tarjeta guardada' : 'Card on file'}</p>
          <small>
            {es
              ? 'Una nueva tarjeta se usará para futuros compromisos. Para cambiar un compromiso existente, confírmalo en Mis compromisos.'
              : 'A new default card applies to future pledges. To switch an existing pledge, confirm it separately under My pledges.'}
          </small>
          <TextButton
            className='quiet compact'
            type='button'
            data-pw='replace-card'
            busy={pending}
            onClick={() => {
              setReplacing(!replacing)
              setFields(undefined)
            }}
            label={
              replacing
                ? es
                  ? 'Mantener tarjeta'
                  : 'Keep current card'
                : es
                  ? 'Cambiar tarjeta predeterminada'
                  : 'Replace default card'
            }
          />
        </>
      )}
      {(!saved || replacing) && (
        <>
          <p>
            {es
              ? 'Usa una tarjeta de prueba. Funraise solo simula el cobro cuando se confirma la acción.'
              : 'Use a test card. Funraise simulates the charge only after staff verify the action.'}
          </p>
          {preview ? (
            <TextButton
              type='button'
              data-pw='test-card'
              busy={pending}
              onClick={() => submit(() => saveCard('fake-valid-nonce'))}
              label={
                saved
                  ? es
                    ? 'Usar nueva tarjeta de prueba'
                    : 'Use new test card'
                  : es
                    ? 'Añadir tarjeta de prueba'
                    : 'Add test card'
              }
            />
          ) : (
            <>
              <p>Braintree Sandbox · {es ? 'Solo tarjetas de prueba' : 'Test cards only'}</p>
              <CardFields
                es={es}
                hidden={!fields}
              />
              <TextButton
                type='button'
                data-pw='save-card'
                busy={pending}
                onClick={() =>
                  submit(async () => {
                    if (!fields) setFields(await openCardFields())
                    else {
                      await saveCard((await fields.tokenize()).nonce)
                      setFields(undefined)
                    }
                  })
                }
                label={
                  fields
                    ? es
                      ? 'Guardar tarjeta'
                      : 'Save card'
                    : es
                      ? 'Añadir tarjeta'
                      : 'Add card'
                }
              />
            </>
          )}
        </>
      )}
    </>
  )
}
