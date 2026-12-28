import { createPsql } from '@vouchington/postgres'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('Set DATABASE_URL to a PostgreSQL 18 database')
export const psql = createPsql({ connectionString, migrationExtensions: [] })

// Named executors let the SQL analyzer trace queries and their transaction scopes.
export type { TransactionQuery } from '@vouchington/postgres'
export const { read, write } = psql
export function beginTransaction() {
  return psql.beginTransaction()
}
