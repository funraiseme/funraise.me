import { createPetition } from '../petitions/create.mts'
import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'

const author = '019d1100-0000-7000-8000-000000000001'
const trails = '019d1100-0000-7000-8000-000000000002'
const repairs = '019d1100-0000-7000-8000-000000000003'
const bay = '019d1100-0000-7000-8000-000000000004'
const repair = '019d1100-0000-7000-8000-000000000005'
const coast = '019d1100-0000-7000-8000-000000000006'

export function previewPetitionId(id: string | undefined) {
  if (id === 'repair' || id === repair) return repair
  if (id === 'coast' || id === coast) return coast
  return null
}

export async function seedPreview() {
  const { rows } = await psql.read<{ name: string }>(sql`/* checkPreviewDatabase */
    SELECT current_database() AS name
  `)
  if (!rows[0].name.startsWith('voucha-tmp-')) throw new Error('Preview requires a disposable voucha-tmp- database')
  await using tx = await psql.beginTransaction()
  await tx(sql`/* seedPreviewAuthor */
    INSERT INTO users (id) VALUES (${author}) ON CONFLICT DO NOTHING
  `)
  await tx(sql`/* seedPreviewCharities */
    INSERT INTO topics (id, type, name) VALUES
      (${trails}, 'charity', 'Evergreen Trails'),
      (${repairs}, 'charity', 'Repair Together'),
      (${bay}, 'charity', 'The Blue Bay Fund')
    ON CONFLICT DO NOTHING
  `)
  const existing = await tx<{ id: string }>(sql`/* existingPreviewPetitions */
    SELECT id FROM posts WHERE id IN (${repair}, ${coast})
  `)
  if (!existing.rows.some(post => post.id === repair)) {
    await createPetition(tx, {
      id: repair, authorId: author, title: 'Ask Pine & Peak to offer free gear repairs',
      charityIds: [trails, repairs],
    })
  }
  if (!existing.rows.some(post => post.id === coast)) {
    await createPetition(tx, {
      id: coast, authorId: author, title: 'Ask Bayline Ferries to retire single-use bottles',
      charityIds: [bay],
    })
  }
  await tx.commit()
}

export async function createPreviewSupporter() {
  const { rows } = await psql.write<{ owner_id: string; card_id: string }>(sql`/* createPreviewSupporter */
    WITH supporter AS (INSERT INTO users DEFAULT VALUES RETURNING id)
    INSERT INTO saved_cards (owner_id) SELECT id FROM supporter RETURNING owner_id, card_id
  `)
  return { ownerId: rows[0].owner_id, cardId: rows[0].card_id }
}
