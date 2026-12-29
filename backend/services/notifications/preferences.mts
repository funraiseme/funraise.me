import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Preferences = { reminders: boolean; expirations: boolean }

export async function preferences(userId: string) {
  const { rows } = await write<Preferences>(sql`/* deadlinePreferences */
    SELECT reminders_enabled_at IS NOT NULL AS reminders,
      expirations_enabled_at IS NOT NULL AS expirations
    FROM notification_preferences WHERE user_email_id = ${userId}
  `)
  return rows[0] ?? { reminders: false, expirations: false }
}

export async function setPreferences(userId: string, settings: Preferences) {
  // Saving unrelated changes must not reset the original consent timestamp.
  await write(sql`/* saveDeadlinePreferences */
    INSERT INTO notification_preferences AS p (user_email_id, reminders_enabled_at, expirations_enabled_at)
    VALUES (${userId}, CASE WHEN ${settings.reminders} THEN statement_timestamp() END,
      CASE WHEN ${settings.expirations} THEN statement_timestamp() END)
    ON CONFLICT (user_email_id) DO UPDATE SET
      reminders_enabled_at = CASE WHEN excluded.reminders_enabled_at IS NOT NULL
        THEN COALESCE(p.reminders_enabled_at, excluded.reminders_enabled_at) END,
      expirations_enabled_at = CASE WHEN excluded.expirations_enabled_at IS NOT NULL
        THEN COALESCE(p.expirations_enabled_at, excluded.expirations_enabled_at) END
  `)
}
