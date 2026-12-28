import { createHash } from 'node:crypto'

export function previewSessionKey(session: string) {
  return `funraise:preview-session:${createHash('sha256').update(session).digest('hex')}`
}
