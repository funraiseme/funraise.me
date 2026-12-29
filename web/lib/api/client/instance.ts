'use client'

import { newTrace, webSpan } from '../trace'
import { ClientRequest } from '@vouchington/api-client'

export const clientApi = new ClientRequest({
  headers: () => ({ traceparent: webSpan(newTrace()).traceparent }),
})
