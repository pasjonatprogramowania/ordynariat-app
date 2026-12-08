import { describe, expect, it } from 'vitest'
import { splitForRetry } from './assistantRetry'

const msg = (id: string, role: 'user' | 'assistant', text: string) => ({
  id,
  role,
  parts: [{ type: 'text' as const, text }],
})

describe('ponowienie po błędzie asystenta (ADR-0064)', () => {
  it('bez pytania użytkownika nie ma czego ponowić', () => {
    expect(splitForRetry([])).toBeNull()
  })

  it('zwraca treść ostatniego pytania i historię sprzed niego', () => {
    const history = [msg('1', 'user', 'Pierwsze'), msg('2', 'assistant', 'Odp.')]
    const plan = splitForRetry([...history, msg('3', 'user', 'Ostatnie')])
    expect(plan?.text).toBe('Ostatnie')
    expect(plan?.history).toEqual(history)
  })
})
