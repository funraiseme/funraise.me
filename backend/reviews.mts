type Topic = { type: 'brand' | 'charity' } | { type: 'person'; publicFigure?: boolean }
type ReviewSettings = Readonly<Record<Topic['type'], boolean>>

export function canReview(topic: Topic, enabled: ReviewSettings) {
  return enabled[topic.type] && (topic.type !== 'person' || topic.publicFigure === true)
}
