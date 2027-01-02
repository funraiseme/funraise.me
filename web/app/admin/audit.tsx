import { GrantReleaseRecord } from './grant-release'
import Link from 'next/link'
import { auditLog } from '../../lib/api/server/admin'
import { calendar } from '../dates'
import { AdminMore } from './more'

const labels: Record<string, [string, string]> = {
  grant_admin: ['Administrator access granted', 'Acceso de administrador concedido'],
  revoke_admin: ['Administrator access revoked', 'Acceso de administrador revocado'],
  bootstrap_admin: ['First administrator provisioned', 'Primer administrador asignado'],
  role_member: ['Member role assigned', 'Rol de miembro asignado'],
  role_staff: ['Staff role assigned', 'Rol de personal asignado'],
  role_moderator: ['Moderator role assigned', 'Rol de moderador asignado'],
  suspend: ['Account suspended', 'Cuenta suspendida'],
  restore: ['Account reinstated', 'Cuenta restablecida'],
  enable_completion: ['Completion permission granted', 'Permiso de confirmación concedido'],
  disable_completion: ['Completion permission revoked', 'Permiso de confirmación revocado'],
  approve_completion: ['Completion approved', 'Cumplimiento aprobado'],
  request_collection: ['Collection requested', 'Cobros solicitados'],
  accept_evidence: ['Evidence accepted', 'Evidencia aceptada'],
  dismiss_evidence: ['Evidence dismissed', 'Evidencia descartada'],
  accept_challenge: ['Challenge accepted', 'Impugnación aceptada'],
  dismiss_challenge: ['Challenge dismissed', 'Impugnación descartada'],
  hide: ['Reported content hidden', 'Contenido denunciado ocultado'],
  dismiss: ['Report dismissed', 'Denuncia descartada'],
  reverify_charity: ['Charity verification renewed', 'Verificación renovada'],
  verify_charity: ['Charity verified', 'Organización verificada'],
  reject_charity: ['Charity application rejected', 'Solicitud de organización rechazada'],
  revoke_charity: ['Charity verification revoked', 'Verificación de organización revocada'],
  public_figure: ['Public figure designated', 'Figura pública designada'],
  private_person: ['Public figure status removed', 'Clasificación de figura pública retirada'],
  enable_reviews: ['Reviews enabled', 'Reseñas activadas'],
  disable_reviews: ['Reviews disabled', 'Reseñas desactivadas'],
  request_grant: ['Grant requested', 'Subvención solicitada'],
  approve_grant: ['Grant approved', 'Subvención aprobada'],
  start_grant_transfer: ['Grant transfer started', 'Transferencia de subvención iniciada'],
  release_grant_transfer: ['Unpaid transfer released', 'Transferencia sin pago liberada'],
  cancel_grant: ['Grant cancelled', 'Subvención cancelada'],
  request_refund_release: ['Refund hold release requested', 'Liberación de reembolso solicitada'],
  approve_refund_release: ['Refund hold release approved', 'Liberación de reembolso aprobada'],
  cancel_refund_release: ['Refund hold release cancelled', 'Liberación de reembolso cancelada'],
  request_dispute_release: ['Dispute hold release requested', 'Liberación de disputa solicitada'],
  approve_dispute_release: ['Dispute hold release approved', 'Liberación de disputa aprobada'],
  cancel_dispute_release: ['Dispute hold release cancelled', 'Liberación de disputa cancelada'],
  accepted: ['Payment notice acceptance confirmed', 'Aceptación del aviso de pago confirmada'],
  retry: ['Payment notice retry authorized', 'Reintento del aviso de pago autorizado'],
  resolve_processor_issue: [
    'Processor discrepancy resolved',
    'Discrepancia del procesador resuelta',
  ],
  import_adjustment: ['Adjustment imported', 'Ajuste importado'],
}

export async function Audit({
  es,
  cursor,
  access,
}: {
  es: boolean
  cursor?: string
  access: boolean
}) {
  const { items, nextCursor } = await auditLog(cursor, access)
  const clock = calendar[es ? 'es' : 'en'].minute
  return (
    <section className='stack'>
      <h2>{es ? 'Registro de decisiones' : 'Decision log'}</h2>
      <Link
        data-pw='audit-scope'
        prefetch={false}
        href={`/admin?tab=audit${access ? '' : '&state=access'}${es ? '&lang=es' : ''}`}
      >
        {access
          ? es
            ? 'Ver todas las decisiones'
            : 'All decisions'
          : es
            ? 'Historial de acceso'
            : 'Access history'}
      </Link>
      <p>
        {access
          ? es
            ? 'Cambios de roles y suspensiones.'
            : 'Role changes and suspensions.'
          : es
            ? 'Decisiones financieras y de moderación, de más reciente a más antigua.'
            : 'Financial and moderation decisions, newest first.'}
      </p>
      {!items.length && <p>{es ? 'No hay decisiones registradas.' : 'No decisions recorded.'}</p>}
      {items.map(item => (
        <article
          key={item.id}
          className='card stack'
          data-pw='audit-decision'
        >
          <strong>{labels[item.decision]?.[es ? 1 : 0] ?? item.decision}</strong>
          <time dateTime={item.occurredAt}>{clock.format(new Date(item.occurredAt))} UTC</time>
          <small>
            {es ? 'Operador' : 'Operator'} · {item.actor}
          </small>
          <small>
            {es ? 'Registro o ajuste' : 'Record or setting'} · {item.subject}
          </small>
          {item.decision === 'release_grant_transfer' && (
            <GrantReleaseRecord
              grantId={item.subject}
              es={es}
            />
          )}
        </article>
      ))}
      <AdminMore
        es={es}
        cursor={nextCursor}
        tab='audit'
        state={access ? 'access' : undefined}
      />
    </section>
  )
}
