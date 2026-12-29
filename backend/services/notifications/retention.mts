import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

// Only acknowledged social inbox entries are disposable. Never sweep payment
// deliveries, receipts, decision records or the underlying follows and replies.
export async function pruneReadNotifications(setting: string | undefined) {
  if (!setting) return 0
  if (!/^[1-9][0-9]{0,3}$/u.test(setting) || Number(setting) > 3650)
    throw new Error('READ_NOTIFICATION_RETENTION_DAYS must be between 1 and 3650')
  const { rowCount } = await write(sql`/* pruneReadNotifications */
    WITH candidates AS (
      SELECT id FROM user_notifications
      WHERE read_at < statement_timestamp() - make_interval(days => ${Number(setting)})
      ORDER BY read_at, id LIMIT 100
    )
    DELETE FROM user_notifications n USING candidates c WHERE n.id = c.id
  `)
  return rowCount ?? 0
}
