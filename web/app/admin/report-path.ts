export function reportPath(es: boolean, resolved: boolean, id?: string) {
  return `/admin?tab=${resolved ? 'resolved' : 'reports'}${id ? `&state=${id}` : ''}${es ? '&lang=es' : ''}`
}
