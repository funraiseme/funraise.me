// Bun enforces the per-file threshold on loaded files. A never-imported module has no LCOV record.
const processEntrypoints = new Set([
  'backend/data-stores/psql/migrate.mts',
  'backend/entrypoints/api/index.mts',
  'backend/entrypoints/bootstrap-admin/index.mts',
  'backend/entrypoints/worker/index.mts',
  'backend/entrypoints/import-payments/index.mts',
])
const report = await Bun.file('coverage/lcov.info').text()
const measured = new Set<string>()
for (const record of report.split('end_of_record')) {
  const path = /^SF:(.+)$/mu.exec(record)?.[1]
  if (path && /^LH:[1-9][0-9]*$/mu.test(record)) measured.add(path)
}
const missing: string[] = []
for (const file of new Bun.Glob('{backend,cloudflare-worker}/**/*.{mts,ts}').scanSync('.')) {
  if (processEntrypoints.delete(file) || /\.test\.m?ts$/u.test(file)) continue
  if (!measured.has(file)) missing.push(file)
}
if (processEntrypoints.size)
  throw new Error(`Obsolete process entrypoints: ${[...processEntrypoints].join(', ')}`)
if (missing.length) throw new Error(`No executed lines in Bun coverage: ${missing.join(', ')}`)
console.info(`Checked ${measured.size} LCOV records`)
