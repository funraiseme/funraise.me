export function newTrace() {
  return crypto.randomUUID().replaceAll('-', '')
}

export function webSpan(traceId: string) {
  const spanId = newTrace().slice(-16)
  return { traceId, spanId, traceparent: `00-${traceId}-${spanId}-01` }
}
