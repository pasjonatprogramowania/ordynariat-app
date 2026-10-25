/**
 * Testy reguł ekranu użytkowników (E3-11) - czyste funkcje z `utils/users`.
 */
import { describe, expect, it } from 'vitest'
import { canRevokeAdmin, confirmationMatches, normalizeEmail } from '@/utils/users'

describe('normalizeEmail', () => {
  it('obcina spacje i małe litery', () => {
    expect(normalizeEmail('  Jan@Example.COM ')).toBe('jan@example.com')
  })

  it('pusty adres zostaje pusty', () => {
    expect(normalizeEmail('   ')).toBe('')
  })
})

describe('canRevokeAdmin', () => {
  it('pozwala odebrać rolę innemu użytkownikowi', () => {
    expect(canRevokeAdmin('id-1', 'id-2')).toBe(true)
  })

  it('blokuje odebranie roli sobie samemu', () => {
    expect(canRevokeAdmin('id-1', 'id-1')).toBe(false)
  })

  it('blokuje, gdy brak zalogowanego użytkownika', () => {
    expect(canRevokeAdmin(null, 'id-2')).toBe(false)
    expect(canRevokeAdmin('', 'id-2')).toBe(false)
  })
})

describe('confirmationMatches', () => {
  it('zgadza się mimo wielkości liter i spacji', () => {
    expect(confirmationMatches(' Jan@Example.com ', 'jan@example.com')).toBe(true)
  })

  it('nie zgadza się dla innego adresu', () => {
    expect(confirmationMatches('anna@example.com', 'jan@example.com')).toBe(false)
  })

  it('nie zgadza się dla pustego przepisania', () => {
    expect(confirmationMatches('', 'jan@example.com')).toBe(false)
  })
})
