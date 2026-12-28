import type { PoolClient } from 'pg'
import { join } from 'node:path'
import { loadSqlParserModule } from '@vouchington/postgres'
import { runViews } from '@vouchington/postgres/views'
import { psql } from './index.mts'

try {
  await loadSqlParserModule()
  await psql.withMigrationSession(async (client: PoolClient) => {
    await psql.runMigrations(join(import.meta.dirname, 'migrations'), { client, logger: console })
    await runViews({
      folder: join(import.meta.dirname, 'views'),
      writer: (input, values) => psql.write(input, values, { client }),
      withTransaction: handler => psql.withTransactionOptions({ client }, handler),
      logger: console,
    })
  })
} finally {
  await psql.close()
}
