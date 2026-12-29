import Link from 'next/link'
export function AdminMore({
  es,
  tab,
  cursor,
  state,
}: {
  es: boolean
  tab: string
  state?: string
  cursor: string | null
}) {
  return cursor ? (
    <Link
      prefetch={false}
      data-pw='admin-more'
      href={`/admin?tab=${tab}&cursor=${encodeURIComponent(cursor)}${state ? `&state=${encodeURIComponent(state)}` : ''}${es ? '&lang=es' : ''}`}
    >
      {es ? 'Siguiente' : 'Next page'}
    </Link>
  ) : null
}
