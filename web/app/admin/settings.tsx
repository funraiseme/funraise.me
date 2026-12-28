import { reviews } from '../../lib/api/server/admin'
import { Control } from './control'

export async function Settings({
  es,
  permissions,
}: {
  es: boolean
  permissions: Record<string, boolean>
}) {
  const { settings } = await reviews()
  const labels: Record<string, string> = es
    ? {
        staff: 'Personal',
        moderator: 'Moderadores',
        person: 'Figuras públicas',
        brand: 'Marcas',
        charity: 'Organizaciones',
      }
    : {
        staff: 'Staff',
        moderator: 'Moderators',
        person: 'Public figures',
        brand: 'Brands',
        charity: 'Charities',
      }
  const toggle = (enabled: boolean) => {
    return enabled ? (es ? 'Desactivar' : 'Disable') : es ? 'Activar' : 'Enable'
  }
  return (
    <section className='panel stack'>
      <h2>{es ? 'Aprobar peticiones cumplidas' : 'Approve completed petitions'}</h2>
      {['moderator', 'staff'].map(key => (
        <Control
          key={key}
          es={es}
          endpoint='admin/permissions'
          data={{ role: key, enabled: !permissions[key] }}
          label={`${toggle(permissions[key])} · ${labels[key]}`}
        />
      ))}
      <h2>{es ? 'Reseñas' : 'Reviews'}</h2>
      {Object.entries(settings).map(([type, enabled]) => (
        <Control
          key={type}
          es={es}
          endpoint='review-settings'
          data={{ type, enabled: !enabled }}
          label={`${toggle(enabled)} · ${labels[type]}`}
        />
      ))}
    </section>
  )
}
