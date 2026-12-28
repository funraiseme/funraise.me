import { paymentProvider } from '../payments/gateway.mts'
import { attachCard } from '../payments/cards.mts'
import { createPetition } from '../petitions/create.mts'
import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'

const author = '019d1100-0000-7000-8000-000000000001'
const trails = '019d1100-0000-7000-8000-000000000002'
const repairs = '019d1100-0000-7000-8000-000000000003'
const bay = '019d1100-0000-7000-8000-000000000004'
const repair = '019d1100-0000-7000-8000-000000000005'
const coast = '019d1100-0000-7000-8000-000000000006'

const discussion = '019d1100-0000-7000-8000-000000000007'
const store = '019d1100-0000-7000-8000-000000000008'
const ferry = '019d1100-0000-7000-8000-000000000009'
const admin = '019d1100-0000-7000-8000-000000000010'

export function previewPetitionId(id: string | undefined) {
  if (id === 'repair' || id === repair) return repair
  if (id === 'coast' || id === coast) return coast
  return null
}

export async function seedPreview() {
  if (paymentProvider() !== 'preview') throw new Error('Preview fixtures require local preview payments')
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
  const examples = [
    {
      id: repair, authorId: author, title: 'Ask Pine & Peak to offer free gear repairs',
      charityIds: [trails, repairs],
    },
    {
      id: coast, authorId: author, title: 'Ask Bayline Ferries to retire single-use bottles',
      charityIds: [bay],
    },
  ]
  await Promise.all(examples.map(async example => {
    if (!existing.rows.some(post => post.id === example.id)) await createPetition(tx, example)
  }))
  await tx(sql`/* seedDemoAdministrator */
    INSERT INTO users (id, role) VALUES (${admin}, 'admin') ON CONFLICT DO NOTHING
  `)
  await Promise.all([
    tx(sql`/* seedDemoNames */
    INSERT INTO user_profiles (user_id, name) VALUES (${admin}, 'Preview Admin'), (${author}, 'River')
    ON CONFLICT DO NOTHING
    `),
    tx(sql`/* seedDemoAddress */
    INSERT INTO user_emails (user_id, address, locale) VALUES (${admin}, 'admin@example.test', 'en')
    ON CONFLICT DO NOTHING
    `),
    tx(sql`/* seedDemoTargets */
    INSERT INTO topics (id, type, name) VALUES (${store}, 'brand', 'Pine & Peak'), (${ferry}, 'brand', 'Bayline Ferries')
    ON CONFLICT DO NOTHING
    `),
    tx(sql`/* seedDemoVerification */
    INSERT INTO verified_charities (charity_id, verified_by_id)
    VALUES (${trails}, ${admin}), (${repairs}, ${admin}), (${bay}, ${admin})
    ON CONFLICT DO NOTHING
    `),
    tx(sql`/* seedDemoDiscussion */
    INSERT INTO posts (id, type, author_user_id, title)
    VALUES (${discussion}, 'discussion', ${author}, 'How can we tell whether a repair program is working?')
    ON CONFLICT DO NOTHING
    `),
  ])
  await tx(sql`/* seedDemoDetails */
    INSERT INTO post_details (post_id, topic_id, body) VALUES
      (${discussion}, ${store}, 'I would ask the store to publish the repair schedule and share how many items they fixed each month.'),
      (${repair}, ${store}, 'Pine & Peak must hold a free repair day at every store and publish a report from each location.'),
      (${coast}, ${ferry}, 'Every ferry must have a working refill station and stop selling single-use water bottles.')
    ON CONFLICT DO NOTHING
  `)
  await tx.commit()
}

export async function createPreviewSupporter() {
  const { rows } = await psql.write<{ id: string }>(sql`/* createPreviewSupporter */
    INSERT INTO users DEFAULT VALUES RETURNING id
  `)
  const ownerId = rows[0].id
  return { ownerId, cardId: await attachCard(ownerId, 'fake-valid-nonce') }
}
