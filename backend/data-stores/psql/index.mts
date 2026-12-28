import { createPsql } from '@vouchington/postgres'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('Set DATABASE_URL to a PostgreSQL 18 database')
export const psql = createPsql({ connectionString, migrationExtensions: [] })
