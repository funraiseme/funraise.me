import { expect, test } from 'bun:test'
import { canReview } from './reviews.mts'

test('personal reviews require both public figure status and permission for the type', () => {
  const settings = { brand: false, charity: true, person: true }
  expect(canReview({ type: 'brand' }, settings)).toBe(false)
  expect(canReview({ type: 'charity' }, settings)).toBe(true)
  expect(canReview({ type: 'person' }, settings)).toBe(false)
  expect(canReview({ type: 'person', publicFigure: false }, settings)).toBe(false)
  expect(canReview({ type: 'person', publicFigure: true }, settings)).toBe(true)
  expect(canReview({ type: 'person', publicFigure: true }, { ...settings, person: false })).toBe(false)
})
