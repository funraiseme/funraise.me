import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { scanCurrentPage } from './helpers/accessibility'
import { navigateTo } from './helpers/hydration'
import { signIn } from './helpers/sign-in'
import { test } from './helpers/test'

const phone = { width: 320, height: 760 }

async function publishWidePetition(page: Page) {
  const title = 'W'.repeat(110)
  const response = await page.request.post('/api/v1/posts', {
    data: {
      type: 'petition',
      title,
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds: ['019d1100-0000-7000-8000-000000000002'],
      body: `Document access at https://example.test/${crypto.randomUUID()}/${'p'.repeat(160)}`,
    },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  return id
}

function routes(postId: string) {
  const manifest: Record<string, string> = JSON.parse(
    readFileSync('web/.next/app-path-routes-manifest.json', 'utf8'),
  )
  const examples = new Map([
    ['/topics/[id]', '/topics/019d1100-0000-7000-8000-000000000002'],
    ['/posts/[id]', `/posts/${postId}`],
    ['/people/[id]', '/people/019d1100-0000-7000-8000-000000000001'],
  ])
  return Object.entries(manifest)
    .filter(([entry]) => entry.endsWith('/page') && !entry.startsWith('/_'))
    .map(([, path]) => examples.get(path) ?? path)
}

async function checkPage(page: Page, path: string) {
  await navigateTo(page, path)
  await expect(page).toHaveTitle(/.+ · funraise\.me$/u)
  const main = page.getByRole('main')
  await expect(main).toHaveCount(1)
  await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByTestId('recover-page')).toHaveCount(0)
  const overflow = await page.locator('html').evaluate(root => root.scrollWidth - root.clientWidth)
  expect(overflow, path).toBe(0)
  if (path.startsWith('/posts/')) {
    const card = main.getByRole('article').filter({ has: page.getByRole('heading', { level: 1 }) })
    const panel = await card.boundingBox()
    const link = await card.getByTestId('post-author').boundingBox()
    if (!panel || !link) throw new Error('Missing post or author link')
    expect(link.x).toBeGreaterThanOrEqual(panel.x)
    expect(link.x + link.width).toBeLessThanOrEqual(Math.min(phone.width, panel.x + panel.width))
  }
}

type Role = 'visitor' | 'member' | 'administrator'

async function inspectPage(page: Page, role: Role, path: string) {
  const target = role === 'visitor' && path !== '/' && path !== '/es' ? `${path}?lang=es` : path
  await checkPage(page, target)
  if (role === 'visitor' && ['/admin', '/create', '/notifications'].includes(path)) {
    await expect(page.getByTestId('sign-in')).toHaveAttribute('href', '/account?lang=es')
  }
  if (
    role === 'visitor' ||
    (role === 'member' && path === '/create') ||
    (role === 'administrator' && path === '/admin')
  ) {
    expect(await scanCurrentPage(page)).toStrictEqual([])
  }
}

async function visit(page: Page, role: Role, paths: string[]) {
  const [path, ...next] = paths
  if (!path) return

  await test.step(path, () => inspectPage(page, role, path))

  await visit(page, role, next)
}

async function sweep(page: Page, role: Role, postId = '019d1100-0000-7000-8000-000000000005') {
  let unauthorized: string | undefined
  page.on('response', response => {
    if (response.status() === 401) unauthorized = new URL(response.url()).pathname
  })
  await page.setViewportSize(phone)
  const paths = routes(postId)
  expect(paths).toContain('/')
  await visit(page, role, paths)
  return unauthorized
}

test('every signed-out page has a title, main heading and accessible narrow layout', async ({
  page,
}) => {
  expect(await sweep(page, 'visitor')).toBeUndefined()
})

test('member pages fit a narrow screen with long petition titles and evidence URLs', async ({
  page,
}) => {
  await signIn(page, `${crypto.randomUUID()}@example.test`)
  expect(await sweep(page, 'member', await publishWidePetition(page))).toBeUndefined()
})

test('administrator pages and navigation fit a narrow screen', async ({ page }) => {
  await signIn(page, 'reviewer@example.test')
  expect(await sweep(page, 'administrator')).toBeUndefined()
})
