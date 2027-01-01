import { json, text } from 'node:stream/consumers'
import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'
import { expect, type Page, type Locator } from '@playwright/test'

const api = 'http://127.0.0.1:3200/api/v1'

async function readCsv(page: Page, link: Locator, filename: string) {
  const ready = page.waitForEvent('download')
  await link.click()
  const download = await ready
  expect(download.suggestedFilename()).toBe(filename)
  return (await text(await download.createReadStream())).split('\r\n')
}

test('public accounts break out both beneficiaries without personal pledge data', async ({
  request,
}) => {
  const response = await request.get(`${api}/petitions/repair`)
  const { petition } = await response.json()
  const totals = await request.get(`${api}/accounting/${petition.id}`)
  expect(totals.ok()).toBe(true)
  const {
    accounting,
  }: {
    accounting: {
      currency: string
      pledgedCents: string
      charities: { charityName: string; pledgedCents: string }[]
    }
  } = await totals.json()
  expect(accounting.currency).toBe('USD')
  expect(accounting.charities).toHaveLength(2)
  const [first, second] = accounting.charities
  expect(first.charityName).toBe('Evergreen Trails')
  expect(second.charityName).toBe('Repair Together')
  expect(first).not.toHaveProperty('ownCents')
  expect(BigInt(accounting.pledgedCents)).toBe(
    BigInt(first.pledgedCents) + BigInt(second.pledgedCents),
  )
  const missing = await request.get(`${api}/accounting/missing`)
  expect(missing.status()).toBe(404)
})

test('API checks session, membership in petition and duplicates for each beneficiary', async ({
  request,
}) => {
  const { petition } = await (await request.get(`${api}/petitions/repair`)).json()
  const data = { charityId: petition.charities[0].charityId, usdCents: 101 }
  const url = `${api}/petitions/repair/pledges`
  expect((await request.post(url, { data })).status()).toBe(401)
  expect((await request.post(`${api}/preview-sessions`, { data: {} })).status()).toBe(201)
  expect((await request.post(`${api}/petitions/coast/pledges`, { data })).status()).toBe(422)
  expect((await request.post(url, { data })).status()).toBe(201)
  expect((await request.post(url, { data })).status()).toBe(422)
  const updated = await request.get(`${api}/petitions/repair`)
  expect((await updated.json()).petition.charities[0].ownCents).toBe('101')
})

test('the public ledger itemizes payments for each charity without donor identities', async ({
  page,
}) => {
  await navigateTo(page, '/accounting')
  await expect(page.getByRole('heading', { name: 'Public accounting' })).toBeVisible()
  await page.getByTestId('accounts-detail').filter({ hasText: 'Pine & Peak' }).click()
  await expect(page).toHaveURL(/\/accounting\?id=[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { name: 'Statement reconciliation' })).toBeVisible()
  await expect(page.getByText('No statement on file.')).toBeVisible()
  await expect(page.getByText('The figures agree.')).toBeVisible()
  const first = page.getByRole('article', { name: 'Evergreen Trails' })
  await expect(first.getByRole('term')).toHaveText([
    'Pledged',
    'Pending',
    'Declined',
    'Awaiting reconciliation',
    'Settled',
    'Fees',
    'Refunds',
    'Disputes',
    'Grants paid',
    'Remaining balance',
  ])
  await expect(
    page.getByRole('article', { name: 'Repair Together' }).getByRole('definition'),
  ).toHaveCount(10)
  const downloadLink = page.getByTestId('download-accounting')
  await expect(downloadLink).toHaveAccessibleName('Download report (JSON)')
  const petitionId = new URL(page.url()).searchParams.get('id')
  await page.getByTestId('annual-open').click()
  await page.getByTestId('annual-year').fill('2001')
  await page.getByTestId('annual-create').click()
  const grantReady = page.waitForEvent('download')
  await page.getByTestId('annual-download').click()
  const grantFile = await grantReady
  expect(grantFile.suggestedFilename()).toBe(`funraise-grants-${petitionId}-2001.json`)
  expect(await json(await grantFile.createReadStream())).toMatchObject({
    year: '2001',
    scope: 'grants',
    testLedger: true,
    taxReceipt: false,
    petitionId,
  })
  const annual = await readCsv(
    page,
    page.getByTestId('annual-csv'),
    `funraise-grants-${petitionId}-2001.csv`,
  )
  expect(annual).toHaveLength(4)
  expect(annual[1]).toContain(`USD,true,${petitionId},2001,UTC,false,`)
  expect(annual[2]).toContain('Repair Together,0,0,0,0,0,0,0')
  const ready = page.waitForEvent('download')
  await downloadLink.click()
  const download = await ready
  expect(download.suggestedFilename()).toBe(`funraise-${petitionId}.json`)
  const report = await json(await download.createReadStream())
  const rows = await readCsv(page, page.getByTestId('petition-csv'), `funraise-${petitionId}.csv`)
  expect(rows).toStrictEqual([
    'currency,testLedger,petitionId,charityId,charityName,pledges,pledgedCents,pendingCents,declinedCents,uncertainCents,settledCents,feesCents,refundsCents,disputesCents,payoutsCents,balanceCents,linkedGrantCents,grantMismatches',
    expect.stringMatching(
      /^USD,true,[a-f0-9-]+,019d1100-0000-7000-8000-000000000002,Evergreen Trails,\d+,\d+(?:,0){11}$/u,
    ),
    expect.stringMatching(
      /^USD,true,[a-f0-9-]+,019d1100-0000-7000-8000-000000000003,Repair Together,\d+,\d+(?:,0){11}$/u,
    ),
    '',
  ])
  const amounts = {
    pledgedCents: expect.stringMatching(/^\d+$/u),
    pendingCents: '0',
    declinedCents: '0',
    uncertainCents: '0',
    settledCents: '0',
    feesCents: '0',
    refundsCents: '0',
    disputesCents: '0',
    payoutsCents: '0',
    balanceCents: '0',
  }
  expect(report).toStrictEqual({
    petitionId,
    currency: 'USD',
    testLedger: true,
    activity: {
      supporters: expect.any(Number),
      pledges: expect.any(Number),
      settled: 0,
      withdrawn: expect.any(Number),
      withdrawnCents: expect.stringMatching(/^\d+$/u),
    },
    reconciliation: null,
    checks: {
      charityPledgedCents: amounts.pledgedCents,
      charityBalanceCents: '0',
      ledgerBalanceCents: '0',
      payoutsCents: '0',
      linkedGrantCents: '0',
      grantMismatches: 0,
      matched: true,
    },
    totals: amounts,
    charities: [
      {
        charityId: '019d1100-0000-7000-8000-000000000002',
        charityName: 'Evergreen Trails',
        pledges: expect.any(Number),
        ...amounts,
        linkedGrantCents: '0',
        grantMismatches: 0,
      },
      {
        charityId: '019d1100-0000-7000-8000-000000000003',
        charityName: 'Repair Together',
        pledges: expect.any(Number),
        ...amounts,
        linkedGrantCents: '0',
        grantMismatches: 0,
      },
    ],
  })
  await expect(page.getByTestId('all-accounts')).toHaveAttribute('href', '/accounting')
  await page.getByTestId('accounted-post').click()
  await expect(page.getByRole('heading', { name: /Pine & Peak/ })).toBeVisible()
  await page.getByTestId('post-ledger').click()
  await expect(page).toHaveURL(/\/accounting\?id=[0-9a-f-]+$/)
  await page.getByTestId('language').click()
  await expect(page.getByRole('heading', { name: 'Cuentas de la petición' })).toBeVisible()
  await expect(first.getByText('Subvenciones pagadas')).toBeVisible()
  await expect(first.getByText('Saldo restante')).toBeVisible()
  await expect(page.getByText('Las cifras coinciden.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Actividad de la petición' })).toBeVisible()
  await expect(downloadLink).toHaveAccessibleName('Descargar informe (JSON)')
})

test('all-petition reports export aggregate amounts and preserve the selected UTC month in Spanish', async ({
  page,
}) => {
  await navigateTo(page, '/accounting')
  const lifetimeCsv = await readCsv(page, page.getByTestId('global-csv'), 'funraise-all.csv')
  expect(lifetimeCsv[1]).toMatch(/^USD,true,lifetime,\d+,/u)
  const lifetimeReady = page.waitForEvent('download')
  await page.getByTestId('global-report').click()
  const lifetime = await lifetimeReady
  expect(lifetime.suggestedFilename()).toBe('funraise-all.json')
  const amount = expect.stringMatching(/^-?\d+$/u)
  expect(await json(await lifetime.createReadStream())).toStrictEqual({
    scope: 'allPetitions',
    period: 'lifetime',
    currency: 'USD',
    testLedger: true,
    timeZone: 'UTC',
    inProgress: true,
    totals: {
      pledgedCents: amount,
      settledCents: amount,
      feesCents: amount,
      refundsCents: amount,
      disputesCents: amount,
      payoutsCents: amount,
      balanceCents: amount,
    },
  })
  await page.getByTestId('report-month').fill('2001-04')
  await page.getByTestId('view-month').click()
  await expect(page).toHaveURL(/\/accounting\?month=2001-04$/u)
  await expect(page.getByRole('heading', { name: 'Monthly report · 2001-04 UTC' })).toBeVisible()
  await page.getByTestId('language').click()
  await expect(page.getByRole('heading', { name: 'Informe mensual · 2001-04 UTC' })).toBeVisible()
  await expect(page.getByTestId('report-month')).toHaveValue('2001-04')
  const monthReady = page.waitForEvent('download')
  await page.getByTestId('download-month').click()
  const download = await monthReady
  expect(download.suggestedFilename()).toBe('funraise-2001-04.json')
  expect(await json(await download.createReadStream())).toStrictEqual({
    scope: 'allPetitions',
    period: '2001-04',
    currency: 'USD',
    testLedger: true,
    timeZone: 'UTC',
    inProgress: false,
    totals: {
      newPledgesCents: '0',
      canceledPledgesCents: '0',
      settledCents: '0',
      feesCents: '0',
      refundsCents: '0',
      disputesCents: '0',
      payoutsCents: '0',
      netChangeCents: '0',
    },
  })
  const monthCsv = await readCsv(page, page.getByTestId('month-csv'), 'funraise-2001-04.csv')
  expect(monthCsv[1]).toBe('USD,true,2001-04,UTC,false,0,0,0,0,0,0,0,0')
  const balancesCsv = await readCsv(
    page,
    page.getByTestId('balances-csv'),
    'funraise-charities-2001-04.csv',
  )
  expect(balancesCsv).toStrictEqual([
    'currency,testLedger,month,timeZone,inProgress,charityId,charityName,openingCents,settledCents,feesCents,refundsCents,disputesCents,payoutsCents,netChangeCents,closingCents',
    '',
  ])
  const balancesReady = page.waitForEvent('download')
  await page.getByTestId('download-charity-balances').click()
  const balances = await balancesReady
  expect(balances.suggestedFilename()).toBe('funraise-charities-2001-04.json')
  expect(await json(await balances.createReadStream())).toStrictEqual({
    month: '2001-04',
    currency: 'USD',
    timeZone: 'UTC',
    testLedger: true,
    scope: 'charityBalances',
    cursor: null,
    nextCursor: null,
    inProgress: false,
    charities: [],
  })
  await page.getByTestId('global-accounts').click()
  await expect(page.getByRole('heading', { name: 'Contabilidad pública' })).toBeVisible()
})
