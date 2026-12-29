'use client'

import { AccountCard } from './account-card'
import { useStepFocus } from './use-step-focus'
import { Button } from '../../components/ui/button'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { type Challenge, requestCode, signIn, signOut } from '../../lib/api/client/account'

type Props = { es: boolean; name?: string; preview: boolean; saved: boolean }

export function AccountForm({ es, name, preview, saved }: Props) {
  const router = useRouter()
  const [challenge, setChallenge] = useState<Challenge>()
  const fieldRef = useStepFocus(Boolean(challenge))
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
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
    <section
      id='payment-method'
      className='panel stack'
    >
      {name ? (
        <>
          <h2>{name}</h2>
          <AccountCard
            es={es}
            saved={saved}
            preview={preview}
            pending={pending}
            submit={submit}
          />
          <Button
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
                  key='code'
                  ref={fieldRef}
                  data-pw='login-code'
                  name='code'
                  inputMode='numeric'
                  autoComplete='one-time-code'
                  pattern='[0-9]{8}'
                  required
                />
              </label>
              <Button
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
                  key='name'
                  ref={fieldRef}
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
          <Button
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
