'use client'

import { TextButton } from '../../components/text-button'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type SubmitEvent } from 'react'
import { applyForReview } from '../../lib/api/client/social'
import type { ApplicationStatus } from '../../lib/api/server/social'
import { words, type Locale } from '../words'

type Props = {
  application: ApplicationStatus
  locale: Locale
  verified: boolean
  signedIn: boolean
  id: string
}

export function Charity({ application, locale, verified, signedIn, id }: Props) {
  const es = locale === 'es'
  const { profile, limits, rejectionReason } = application
  if (verified)
    return (
      <section className='panel stack'>
        <b>{words[locale].verified}</b>
        {profile && (
          <>
            <p>
              {profile.legalName} · EIN {profile.ein.slice(0, 2)}-{profile.ein.slice(2)}
            </p>
            <p>{profile.website}</p>
          </>
        )}
        <small>
          {es
            ? 'Aprobada por la plataforma para nuevas peticiones.'
            : 'Approved by the platform for new petitions.'}
        </small>
      </section>
    )
  if (application.pending)
    return <output>{es ? 'Solicitud en revisión.' : 'Application under review.'}</output>
  return (
    <section className='panel stack'>
      <p>
        {es
          ? 'Esta organización aún no puede recibir compromisos en nuevas peticiones.'
          : 'This charity is not yet eligible for new petitions.'}
      </p>
      {rejectionReason && (
        <p>
          {es ? 'Solicitud rechazada' : 'Application declined'} · {rejectionReason}
        </p>
      )}
      {signedIn ? (
        <ApplicationForm
          id={id}
          limits={limits}
          es={es}
        />
      ) : (
        <small>
          {es
            ? 'Inicia sesión para solicitar una revisión.'
            : 'Sign in to submit a charity for review.'}
        </small>
      )}
    </section>
  )
}

function ApplicationForm({
  id,
  limits,
  es,
}: {
  id: string
  limits: ApplicationStatus['limits']
  es: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    function value(name: string) {
      const item = data.get(name)
      return typeof item === 'string' ? item : ''
    }
    setFailed(false)
    start(async () => {
      try {
        await applyForReview(id, {
          legalName: value('legalName'),
          ein: value('ein'),
          website: value('website'),
          evidence: value('evidence'),
        })
        start(() => router.refresh())
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <details>
      <summary data-pw='application-open'>
        {es ? 'Solicitar revisión' : 'Apply for charity review'}
      </summary>
      <form
        className='stack'
        onSubmit={submit}
      >
        <p>
          {es
            ? 'Al aprobarse se publicarán el nombre legal, el EIN y el sitio web.'
            : 'The legal name, EIN and website will be public after approval.'}
        </p>
        <label>
          {es ? 'Nombre legal' : 'Legal name'}
          <input
            name='legalName'
            data-pw='legal-name'
            maxLength={limits.legalName}
            required
          />
        </label>
        <label>
          EIN · 12-3456789
          <input
            name='ein'
            data-pw='ein'
            pattern='[0-9]{2}-?[0-9]{7}'
            maxLength={10}
            required
          />
        </label>
        <label>
          {es ? 'Sitio web público HTTPS' : 'Public HTTPS website'}
          <input
            name='website'
            type='url'
            data-pw='website'
            placeholder='https://example.org'
            maxLength={limits.website}
            required
          />
        </label>
        <label>
          {es ? 'Pruebas para el administrador' : 'Evidence for the administrator'}
          <textarea
            name='evidence'
            data-pw='application-evidence'
            maxLength={limits.evidence}
            required
          />
        </label>
        <small>
          {es
            ? 'Incluye una referencia pública. No envíes datos bancarios ni personales.'
            : 'Include a public reference. Keep bank and personal details out of the evidence.'}
        </small>
        <TextButton
          busy={pending}
          data-pw='application-submit'
          label={es ? 'Enviar solicitud' : 'Submit application'}
        />
        {failed && (
          <p role='alert'>
            {es
              ? 'No se pudo enviar. Revisa los datos y el estado de la solicitud.'
              : 'Could not submit. Check the details and application status.'}
          </p>
        )}
      </form>
    </details>
  )
}
