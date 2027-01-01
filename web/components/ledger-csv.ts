type Value = string | number | boolean

// Preserve signed integer cents verbatim. Quote delimiters and prevent names from
// being interpreted as spreadsheet formulas, even after whitespace trimming.
function cell(value: Value) {
  const raw = String(value)
  if (/^-?\d+$/u.test(raw)) return raw
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

// Explicit columns keep the download independent of additional API fields.
export function ledgerCsv<K extends string>(
  context: Record<string, Value>,
  fields: readonly K[],
  rows: readonly Record<K, Value>[],
) {
  const metadata = { currency: 'USD', testLedger: true, ...context }
  const header = [...Object.keys(metadata), ...fields].join(',')
  const values = Object.values(metadata).map(cell)
  const lines = rows.map(row => [...values, ...fields.map(key => cell(row[key]))].join(','))
  return `data:text/csv;charset=utf-8,${encodeURIComponent([header, ...lines, ''].join('\r\n'))}`
}
