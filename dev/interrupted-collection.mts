import { spyOn } from 'bun:test'
import * as gateway from '../backend/services/payments/gateway.mts'
import { collectPledge } from '../backend/services/payments/charges.mts'

if (gateway.paymentProvider() !== 'preview')
  throw new Error('Only synthetic collections are supported')
// Exit without unwinding the worker or recording any response after a durable claim.
spyOn(gateway, 'chargeCard').mockImplementation(() => process.exit(42))
await collectPledge(Bun.argv[2])
throw new Error('No charge claimed')
