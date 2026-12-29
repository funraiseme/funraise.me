export type ChargeJob = { chargeId: string; traceparent?: unknown }

export function isChargeJob(value: unknown): value is ChargeJob {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'chargeId' in value &&
    typeof value.chargeId === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value.chargeId),
  )
}
