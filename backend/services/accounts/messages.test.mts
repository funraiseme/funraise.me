import { expect, test } from 'bun:test'
import { deletionMessage } from './deletion-code.mts'
import { signInMessage } from './email.mts'

for (const locale of ['en', 'es'] as const) {
  test(`account messages explain the action and expiration in ${locale}`, () => {
    const code = '12345678'
    const login = signInMessage(code, locale)
    const deletion = deletionMessage(code, locale)
    const es = locale === 'es'
    expect(login.subject).toContain(es ? 'acceso' : 'sign-in')
    expect(deletion.subject).toContain(es ? 'eliminación' : 'deletion')
    expect(login.text).toContain(es ? 'ignora' : 'ignore')
    expect(deletion.text).toContain(es ? 'no lo compartas' : 'do not share')
    for (const message of [login, deletion]) {
      expect(message.subject).not.toContain(code)
      expect(message.text.split(code)).toHaveLength(2)
      expect(message.text).toContain(es ? '10 minutos' : '10 minutes')
    }
  })
}
