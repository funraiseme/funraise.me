import type { Context } from '@jongleberry/api-server'
import { CompletionConflict } from '../services/petitions/completion.mts'
import { PetitionNotFound } from '../services/petitions/lock.mts'
import { PledgeUnavailableError } from '../services/petitions/pledge.mts'

export function petitionError(ctx: Context, error: unknown, status: 409 | 422 = 409) {
  if (error instanceof PetitionNotFound) return ctx.throw(404, 'Petition not found')
  if (error instanceof PledgeUnavailableError) return ctx.throw(status, 'Pledge unavailable')
  if (error instanceof CompletionConflict) return ctx.throw(409, 'Petition change unavailable')
  if (error instanceof Error && 'code' in error && error.code === '55P03') {
    return ctx.throw(409, 'Petition busy')
  }
  throw error
}
