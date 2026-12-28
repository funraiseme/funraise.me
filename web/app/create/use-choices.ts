'use client'

import { useState, useTransition } from 'react'
import { loadTopics } from '../../lib/api/client/social'
import type { Topic } from '../../lib/api/server/social'

export type Choices = { topics: Topic[]; nextCursor: string | null }

export function useChoices(page: Choices, charityOnly: boolean) {
  const [options, setOptions] = useState(page)
  const [loading, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)
  function handleMore() {
    const cursor = options.nextCursor
    if (!cursor || loading) return
    setFailed(false)
    startTransition(async () => {
      try {
        const next = await loadTopics(cursor, charityOnly ? 'charity' : undefined)
        setOptions({ topics: options.topics.concat(next.topics), nextCursor: next.nextCursor })
      } catch {
        setFailed(true)
      }
    })
  }
  return { options, handleMore, loading, failed }
}
