import { publicPreview, locationFor } from './discovery-metadata'
import type { Locale } from './words'
export async function StructuredPage({
  kind,
  id,
  locale,
}: {
  kind: 'post' | 'topic'
  id: string
  locale: Locale
}) {
  const data = await publicPreview(kind, id, locale)
  if (!data) return null
  const { hit, title, body } = data
  const schema =
    kind === 'topic'
      ? 'CollectionPage'
      : hit.type === 'petition'
        ? 'Article'
        : 'DiscussionForumPosting'
  return (
    <div
      itemScope
      itemType={`https://schema.org/${schema}`}
    >
      <meta
        itemProp='name'
        content={title}
      />
      <meta
        itemProp='url'
        content={locationFor(`/${kind}s/${id}`, locale)}
      />
      {body && (
        <meta
          itemProp='description'
          content={body}
        />
      )}
    </div>
  )
}
