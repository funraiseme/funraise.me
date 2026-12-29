'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '../../components/ui/button'
import { Deletion } from './delete-account'
import { useStepFocus } from './use-step-focus'
import { clearInbox, exportRecords } from '../../lib/api/client/privacy'

function Export({ es }: { es: boolean }) {
  const [busy, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const [part, setPart] = useState<{ number: number; url: string; after: string | null }>()
  const downloadRef = useStepFocus(part?.number ?? 0)
  function prepare() {
    start(async () => {
      setFailed(false)
      try {
        const data = await exportRecords(part?.after ?? undefined)
        const url = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data, null, 2))}`
        setPart({ number: (part?.number ?? 0) + 1, url, after: data.nextCursor })
      } catch {
        setFailed(true)
      }
    })
  }
  return (
    <>
      <p>
        {es
          ? 'Exporta tus datos personales en archivos JSON de hasta 100 registros. Guarda cada parte antes de continuar.'
          : 'Export your account records in JSON files of up to 100 records. Save each part before continuing.'}
      </p>
      {part && (
        <a
          ref={downloadRef}
          href={part.url}
          data-pw='personal-download'
          download={`funraise-me-${part.number}.json`}
        >
          {es ? `Descargar parte ${part.number}` : `Download part ${part.number}`}
        </a>
      )}
      {part?.after !== null && (
        <Button
          data-pw='personal-export'
          type='button'
          busy={busy}
          label={
            part
              ? es
                ? 'Preparar parte siguiente'
                : 'Prepare next part'
              : es
                ? 'Preparar mis datos'
                : 'Prepare my data'
          }
          onClick={prepare}
        />
      )}
      {failed && (
        <p role='alert'>
          {es ? 'No se pudieron exportar los datos.' : 'Unable to prepare the export.'}
        </p>
      )}
    </>
  )
}

function Inbox({ es }: { es: boolean }) {
  const [busy, start] = useTransition()
  const [done, setDone] = useState<boolean>()
  const router = useRouter()
  return (
    <details>
      <summary data-pw='inbox-retention'>
        {es ? 'Borrar notificaciones' : 'Clear notifications'}
      </summary>
      <p>
        {es
          ? 'Se eliminarán todas las notificaciones de tu bandeja de entrada de forma permanente.'
          : 'This permanently clears all existing inbox notifications.'}
      </p>
      <Button
        type='button'
        busy={busy}
        data-pw='clear-inbox'
        label={es ? 'Confirmar borrado' : 'Confirm clearing inbox'}
        onClick={() =>
          start(async () => {
            try {
              await clearInbox()
              setDone(true)
              router.refresh()
            } catch {
              setDone(false)
            }
          })
        }
      />
      {done === true && <output>{es ? 'Bandeja vacía.' : 'Inbox cleared.'}</output>}
      {done === false && (
        <p role='alert'>{es ? 'No se pudo borrar la bandeja.' : 'Could not clear the inbox.'}</p>
      )}
    </details>
  )
}

export function Privacy({ es, member }: { es: boolean; member: boolean }) {
  return (
    <details className='card'>
      <summary data-pw='account-privacy'>{es ? 'Datos y privacidad' : 'Data and privacy'}</summary>
      <div className='stack'>
        <Export es={es} />
        <Inbox es={es} />
        {member && <Deletion es={es} />}
      </div>
    </details>
  )
}
