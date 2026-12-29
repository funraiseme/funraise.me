import { expect, test } from 'bun:test'
import { publication } from './publication.mts'

const requested = new Set(['100000000', '999999990'])
const current = new Date(Date.now() - 86_400_000).toUTCString()

async function archive(rows: string, filename = 'data-download-pub78.txt') {
  const zip = await new Bun.Archive({ [filename]: rows }, { format: 'zip' }).bytes()
  return new Response(zip, {
    headers: { 'last-modified': current, 'content-length': String(zip.length) },
  })
}

const body = (date: string, size: string, status = 200) =>
  publication(
    requested,
    async () =>
      new Response('abc', {
        status,
        headers: { 'last-modified': date, 'content-length': size },
      }),
  )

const load = (text: string, name?: string) => publication(requested, () => archive(text, name))

test('only requested EINs are kept from a complete, sorted Publication 78 archive', async () => {
  const parts: string[] = []
  for (let block = 0; block < 1000; block++) {
    const rows = Array.from(
      { length: 1000 },
      (_, i) => `${100000000 + block * 1000 + i}|A|B|CA|US|PC,EO\r\n`,
    )
    parts.push(rows.join(''))
  }
  const report = await publication(requested, async (url, options) => {
    expect(url).toBe('https://apps.irs.gov/pub/epostcard/data-download-pub78.zip')
    expect(options.redirect).toBe('error')
    return archive(`\r\n${parts.join('')}`)
  })
  expect(report.digest).toMatch(/^[a-f0-9]{64}$/u)
  expect(report.modified.toUTCString()).toBe(current)
  expect([...report.matches]).toEqual([['100000000', { name: 'A', codes: 'PC,EO' }]])
})

test('untrusted timestamps, oversized or incomplete bodies and partial HTTP results fail closed', async () => {
  const old = new Date(Date.now() - 46 * 86400_000).toUTCString()
  const future = new Date(Date.now() + 86400_000).toUTCString()
  await Promise.all([
    expect(body(old, '3')).rejects.toThrow('stale'),
    expect(body(future, '3')).rejects.toThrow('stale'),
    expect(body('', '3')).rejects.toThrow('stale'),
    expect(body(current, '3', 206)).rejects.toThrow('stale'),
    expect(body(current, '100000000')).rejects.toThrow('length'),
    expect(body(current, '4')).rejects.toThrow('Incomplete'),
  ])
})

test('rejects malformed, duplicate, truncated or incorrectly named listings', async () => {
  const line = '100000000|A|City|CA|US|PC\n'
  await Promise.all([
    expect(load('bad\n')).rejects.toThrow('record'),
    expect(load(line + line)).rejects.toThrow('record'),
    expect(load(line)).rejects.toThrow('Incomplete'),
    expect(load(line, 'wrong.txt')).rejects.toThrow('archive'),
    expect(load('x'.repeat(2048))).rejects.toThrow('length'),
  ])
})
