export function parseChallenge(payload: string) {
  const challenge: unknown = JSON.parse(payload)
  if (
    !challenge ||
    typeof challenge !== 'object' ||
    !('email' in challenge) ||
    !('name' in challenge) ||
    !('locale' in challenge) ||
    !('version' in challenge)
  )
    return null
  const { email, name, locale, version } = challenge
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) return null
  if (typeof email !== 'string' || typeof name !== 'string' || (locale !== 'en' && locale !== 'es'))
    return null
  return { email, name, locale, version }
}
