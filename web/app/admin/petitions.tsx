import { Deadline } from '../components/deadline'
import { AdminMore } from './more'
import { Control } from './control'
import { petitions } from '../../lib/api/server/admin'

export async function PetitionQueue({
  es,
  cursor,
  admin,
  canApprove,
}: {
  es: boolean
  cursor?: string
  admin: boolean
  canApprove: boolean
}) {
  const page = await petitions(cursor)
  return (
    <>
      {page.petitions.map(item => (
        <article
          key={item.id}
          className='panel stack'
          data-pw='staff-petition'
        >
          <h2>{item.title}</h2>
          <Deadline
            es={es}
            expiresAt={item.expiresAt}
            expired={item.expired}
            completed={!!item.evidence}
          />
          {!item.queued && !item.expired && item.unverifiedCharities.length > 0 && (
            <p className='prose'>
              <strong>
                {es
                  ? 'Cobros bloqueados hasta que se restablezca la verificación'
                  : 'Collection blocked until verification is restored'}
              </strong>
              {' · '}
              {item.unverifiedCharities.join(', ')}
            </p>
          )}
          {item.evidence ? (
            <>
              <blockquote>{item.evidence}</blockquote>
              {item.queued ? (
                <p>{es ? 'Cobros solicitados' : 'Collection requested'}</p>
              ) : item.challenged ? (
                <p>{es ? 'Cobros suspendidos por impugnación' : 'Collection paused for review'}</p>
              ) : (
                admin &&
                item.unverifiedCharities.length === 0 && (
                  <Control
                    es={es}
                    endpoint={`admin/petitions/${item.id}/collection`}
                    label={es ? 'Iniciar cobros' : 'Start collection'}
                    input='collection'
                  />
                )
              )}
            </>
          ) : (
            !item.expired &&
            canApprove && (
              <Control
                es={es}
                endpoint={`admin/petitions/${item.id}/completion`}
                label={es ? 'Confirmar cumplimiento' : 'Approve completion'}
                input='evidence'
              />
            )
          )}
        </article>
      ))}
      <AdminMore
        es={es}
        tab='petitions'
        cursor={page.nextCursor}
      />
    </>
  )
}
