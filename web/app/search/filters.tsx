'use client'

import { useState } from 'react'
import type { Kind } from '../../lib/api/server/discovery'
import { words, type Locale } from '../words'
type Props = {
  kind: Kind
  locale: Locale
  labels: Record<Kind, string>
  category?: string
  sort?: string
}
export function SearchFilters({ kind, locale, labels, category, sort }: Props) {
  const [choice, setChoice] = useState<string>()
  const selected = choice ?? kind
  const text = words[locale]
  const es = locale === 'es'
  return (
    <>
      <label>
        {es ? 'Buscar en' : 'Search in'}
        <select
          name='type'
          defaultValue={kind}
          onChange={event => setChoice(event.currentTarget.value)}
          data-pw='search-kind'
        >
          {Object.entries(labels).map(([value, label]) => (
            <option
              key={value}
              value={value}
            >
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className='row'>
        <label>
          {es ? 'Tipo de tema' : 'Topic category'}
          <select
            name='category'
            disabled={selected === 'charity'}
            defaultValue={category ?? ''}
            data-pw='search-category'
          >
            <option value=''>{text.allTopics}</option>
            <option value='brand'>{text.brand}</option>
            <option value='person'>{text.publicFigure}</option>
            <option value='charity'>{text.charity}</option>
          </select>
        </label>
        <label>
          {es ? 'Orden de publicaciones' : 'Post order'}
          <select
            name='sort'
            disabled={selected !== 'petition' && selected !== 'discussion'}
            defaultValue={sort ?? 'newest'}
            data-pw='search-sort'
          >
            <option value='newest'>{es ? 'Más recientes' : 'Newest'}</option>
            <option value='trending'>{es ? 'Tendencias' : 'Trending'}</option>
          </select>
        </label>
      </div>
    </>
  )
}
