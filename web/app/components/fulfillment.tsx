import Link from 'next/link'
import { memberEvidence, pendingEvidence } from '../../lib/api/server/fulfillment'
import { AdminMore } from '../admin/more'
import { FulfillmentForm } from './fulfillment-form'

function kindLabel(kind: string, es: boolean) {
  return kind === 'challenge' ? (es ? 'Impugnación' : 'Challenge') : es ? 'Pruebas' : 'Evidence'
}

export async function Fulfillment({
  id,
  es,
  cursor,
  expired,
}: {
  id: string
  expired: boolean
  es: boolean
  cursor?: string
}) {
  const page = await memberEvidence(id, cursor)
  const status = es
    ? { accept: 'Aceptada', dismiss: 'Desestimada', pending: 'En revisión' }
    : { accept: 'Accepted', dismiss: 'Dismissed', pending: 'Under review' }
  return (
    <section
      className='panel stack'
      data-pw='fulfillment'
    >
      <h2>{es ? 'Verificación de la petición' : 'Petition verification'}</h2>
      {page.approval && (
        <blockquote>
          {es ? 'Aprobación del equipo' : 'Staff approval'} · {page.approval}
        </blockquote>
      )}
      {page.queued ? (
        <p>{es ? 'Ya se han solicitado los cobros.' : 'Collection has been requested.'}</p>
      ) : (
        !expired && (
          <>
            <p>
              {es
                ? 'El equipo revisará tus pruebas en privado. Las impugnaciones pendientes bloquean los cobros.'
                : 'Staff review your evidence privately. Pending challenges pause collection.'}
            </p>
            <FulfillmentForm
              es={es}
              id={id}
              challenge={!!page.approval}
            />
          </>
        )
      )}
      {page.items.map(item => (
        <article
          key={item.id}
          data-pw='my-submission'
        >
          <b>
            {kindLabel(item.kind, es)} · {status[item.resolution ?? 'pending']}
          </b>
          <p className='prose'>{item.body}</p>
          {item.reason && <blockquote>{item.reason}</blockquote>}
        </article>
      ))}
      {page.nextCursor && (
        <Link
          prefetch={false}
          data-pw='more-submissions'
          href={`/posts/${id}?history=${page.nextCursor}${es ? '&lang=es' : ''}`}
        >
          {es ? 'Ver anteriores' : 'Older submissions'}
        </Link>
      )}
    </section>
  )
}

export async function ReviewFulfillment({ es, cursor }: { es: boolean; cursor?: string }) {
  const page = await pendingEvidence(cursor)
  return (
    <>
      {!page.items.length && (
        <p>{es ? 'Sin solicitudes pendientes.' : 'No submissions awaiting review.'}</p>
      )}
      {page.items.map(item => (
        <article
          className='panel stack'
          key={item.id}
          data-pw='staff-submission'
        >
          <h2>
            <Link
              prefetch={false}
              data-pw='review-petition'
              href={`/posts/${item.petitionId}${es ? '?lang=es' : ''}`}
            >
              {item.title}
            </Link>
          </h2>
          <b>{kindLabel(item.kind, es)}</b>
          {item.approval && <blockquote>{item.approval}</blockquote>}
          <p className='prose'>{item.body}</p>
          <small>
            {item.kind === 'challenge'
              ? es
                ? 'Al reabrir, se aceptan todas las impugnaciones pendientes y se comparte el motivo con sus autores.'
                : 'Reopening accepts all pending challenges and shares your reason with each challenger.'
              : es
                ? 'Aceptar pruebas no confirma el cumplimiento.'
                : 'Accepting evidence leaves completion for a separate decision.'}
          </small>
          {item.own ? (
            <p>{es ? 'Se necesita otro revisor.' : 'Another reviewer is required.'}</p>
          ) : (
            <FulfillmentForm
              es={es}
              id={item.petitionId}
              challenge={item.kind === 'challenge'}
              review={item.id}
            />
          )}
        </article>
      ))}
      <AdminMore
        es={es}
        tab='fulfillment'
        cursor={page.nextCursor}
      />
    </>
  )
}
