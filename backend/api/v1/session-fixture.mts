import { startChallenge, verifyChallenge } from '../../services/accounts/index.mts'

export async function signIn(name: string, email = `${Bun.randomUUIDv7()}@example.test`) {
  const challenge = await startChallenge(email, name, 'en')
  const verified = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!verified) throw new Error('Test account unavailable')
  return {
    id: verified.account.id,
    session: verified.session,
    email,
    cookie: `funraise-session=${verified.session}`,
  }
}
