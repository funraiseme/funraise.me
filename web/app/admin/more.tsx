import Link from 'next/link'
export function AdminMore({
  es,
  tab,
  cursor,
}: {
  es: boolean
  tab: string
  cursor: string | null
}) {
  return cursor ? (
    <Link
      data-pw='admin-more'
      href={`/admin?tab=${tab}&cursor=${encodeURIComponent(cursor)}${es ? '&lang=es' : ''}`}
    >
      {es ? 'Siguiente' : 'Next page'}
    </Link>
  ) : null
}
