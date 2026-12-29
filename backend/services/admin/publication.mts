import { createHash } from 'node:crypto'

const source = 'https://apps.irs.gov/pub/epostcard/data-download-pub78.zip'
const maxBytes = 64 * 1024 * 1024
type Listing = { name: string; codes: string }
type Download = (url: string, options: RequestInit) => Promise<Response>

async function readBody(response: Response) {
  const length = Number(response.headers.get('content-length'))
  if (!response.body || !Number.isSafeInteger(length) || length <= 0 || length > maxBytes)
    throw new Error('Invalid IRS archive length')
  const bytes = new Uint8Array(length)
  let offset = 0
  for await (const part of response.body) {
    bytes.set(part, offset)
    offset += part.length
  }
  if (offset !== length) throw new Error('Incomplete IRS download')
  return bytes
}

function readRow(line: string, previous: string) {
  const fields = line.split('|')
  const [ein, name, , , , codes] = fields
  if (
    fields.length !== 6 ||
    !/^\d{9}$/u.test(ein) ||
    ein <= previous ||
    !name.trim() ||
    name.length > 300 ||
    codes.length > 100 ||
    !/^[A-Z]+(?:,[A-Z]+)*$/u.test(codes)
  )
    throw new Error('Invalid IRS record')
  return { ein, name, codes }
}

async function scan(file: File, requested: Set<string>) {
  const matches = new Map<string, Listing>()
  let carry = ''
  let previous = ''
  let count = 0
  // Process a chunk at a time so the worker can still dispatch payments.
  const decoder = new TextDecoderStream('utf8', { fatal: true })
  for await (const chunk of file.stream().pipeThrough(decoder)) {
    const lines = (carry + chunk).split('\n')
    carry = lines.pop() ?? ''
    if (carry.length > 1024) throw new Error('Invalid IRS line length')
    for (const line of lines) {
      const value = line.trim()
      if (!value) continue
      const { ein, name, codes } = readRow(value, previous)
      previous = ein
      count++
      if (requested.has(ein)) matches.set(ein, { name, codes })
    }
  }
  if (count < 1_000_000 || carry.trim()) throw new Error('Incomplete IRS listing')
  return matches
}

export async function publication(requested: Set<string>, download: Download = fetch) {
  const response = await download(source, {
    signal: AbortSignal.timeout(60_000),
    redirect: 'error',
  })
  const modified = Date.parse(response.headers.get('last-modified') ?? '')
  const age = Date.now() - modified
  if (response.status !== 200 || !Number.isFinite(age) || age < 0 || age > 45 * 86400_000)
    throw new Error('Unavailable or stale IRS publication')
  const bytes = await readBody(response)
  const digest = createHash('sha256').update(bytes).digest('hex')
  const files = await new Bun.Archive(bytes).files()
  const file = files.get('data-download-pub78.txt')
  if (!file || files.size !== 1 || file.size > 192 * 1024 * 1024)
    throw new Error('Unexpected IRS archive')
  return { modified: new Date(modified), digest, matches: await scan(file, requested) }
}
