'use client'

import { CardFields } from './card-fields'
import { TextButton } from '../../components/text-button'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import {
  type Challenge,
  openCardFields,
  requestCode,
  saveCard,
  signIn,
  signOut,
} from '../../lib/api/client/account'

type Props = { es: boolean; name?: string; preview: boolean; saved: boolean }

export function AccountForm({ es, name, preview, saved }: Props) {
  const router = useRouter()
  const [challenge, setChallenge] = useState<Challenge>()
  const [fields, setFields] = useState<Awaited<ReturnType<typeof openCardFields>>>()
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    return () => {
      void fields?.teardown()
    }
  }, [fields])

  function submit(task: () => Promise<unknown>) {
    setFailed(false)
    start(async () => {
      try {
        await task()
        router.refresh()
      } catch {
        setFailed(true)
      }
    })
  }

  return (
    <section className='panel stack'>
      {name ? (
        <>
          <h2>{name}</h2>
          {saved ? (
            <p data-pw='card-saved'>{es ? 'Tarjeta guardada' : 'Card on file'}</p>
          ) : (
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
                  label={es ? 'Añadir tarjeta de prueba' : 'Add test card'}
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
          <TextButton
            className='quiet'
            type='button'
            data-pw='sign-out'
            busy={pending}
            onClick={() => submit(signOut)}
            label={es ? 'Cerrar sesión' : 'Sign out'}
          />
        </>
      ) : (
        <form
          className='stack'
          onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            function field(key: string) {
              const value = data.get(key)
              return typeof value === 'string' ? value : ''
            }
            submit(async () => {
              if (challenge) await signIn(challenge.challengeId, field('code'))
              else setChallenge(await requestCode(field('email'), field('name'), es ? 'es' : 'en'))
            })
          }}
        >
          {challenge ? (
            <>
              {challenge.previewCode ? (
                <output data-pw='test-code'>{challenge.previewCode}</output>
              ) : (
                <p>
                  {es
                    ? 'Revisa tu correo. El código caduca en 10 minutos.'
                    : 'Check your email. The code expires in 10 minutes.'}
                </p>
              )}
              <label>
                {es ? 'Código' : 'Code'}
                <input
                  data-pw='login-code'
                  name='code'
                  inputMode='numeric'
                  autoComplete='one-time-code'
                  pattern='[0-9]{8}'
                  required
                />
              </label>
              <TextButton
                className='quiet'
                type='button'
                data-pw='start-over'
                onClick={() => setChallenge(undefined)}
                label={es ? 'Volver' : 'Start over'}
              />
            </>
          ) : (
            <>
              {preview && (
                <p>
                  {es ? 'Usa una dirección de prueba' : 'Use a test address'} @example.test ·
                  admin@example.test
                </p>
              )}
              <label>
                {es ? 'Nombre público' : 'Display name'}
                <input
                  data-pw='login-name'
                  name='name'
                  autoComplete='name'
                  maxLength={80}
                  required
                />
              </label>
              <label>
                {es ? 'Correo electrónico' : 'Email'}
                <input
                  data-pw='login-email'
                  name='email'
                  type='email'
                  autoComplete='email'
                  required
                />
              </label>
            </>
          )}
          <TextButton
            type='submit'
            data-pw='login-submit'
            busy={pending}
            label={challenge ? (es ? 'Entrar' : 'Sign in') : es ? 'Solicitar código' : 'Get code'}
          />
        </form>
      )}
      {failed && (
        <p role='alert'>
          {es
            ? 'No se pudo completar. Revisa los datos e inténtalo de nuevo.'
            : 'Unable to continue. Check your details and try again.'}
        </p>
      )}
    </section>
  )
}
