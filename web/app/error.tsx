'use client'

import { Recovery } from './components/recovery'

export default function PageError({ reset }: { reset: () => void }) {
  return <Recovery reset={reset} />
}
