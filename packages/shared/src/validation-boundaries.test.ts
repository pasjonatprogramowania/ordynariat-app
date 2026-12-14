/**
 * Mini-test graniczny (audyt): limity zod i rozjazd komunikatów
 * `validation.phone` / `validation.pesel`.
 *
 * Zielone granice: PESEL 11 cyfr + suma kontrolna, firstName max 80,
 * telefon 6–40. Format PESEL egzekwuje regex i checksum w `validation.ts`
 * (współpraca z równoległą zmianą schematu); ten plik dokłada tylko
 * brakujące granice: 12 znaków, 81 znaków i rozjazd limitu telefonu.
 */
import { describe, expect, it } from 'vitest'
import { signupSchema } from './validation.js'
import sharedPl from './locales/pl.json'

const validSignup = {
  pilgrimageId: 'p-1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '123456789',
  militaryUnit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consentProcessing: true as const,
  consentImage: true as const,
}

const issueKeys = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }): string[] =>
  result.success ? [] : (result.error?.issues.map((issue) => issue.message) ?? [])

describe('granice zod (audyt)', () => {
  it('zły PESEL (po regex): litery, zła suma i 12 znaków odrzucone', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: 'abcdefghijk' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, pesel: '44051401360' }).success).toBe(false)
    const tooLong = signupSchema.safeParse({ ...validSignup, pesel: '440514013599' })
    expect(tooLong.success).toBe(false)
    expect(issueKeys(tooLong)).toContain('validation.pesel')
  })

  it('dobry PESEL (11 cyfr, suma kontrolna) przyjęty', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: '44051401359' }).success).toBe(true)
  })

  it('firstName: 81 znaków odrzucone, 80 przyjęte (limit migracji)', () => {
    expect(signupSchema.safeParse({ ...validSignup, firstName: 'a'.repeat(81) }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, firstName: 'a'.repeat(80) }).success).toBe(true)
  })

  it('walidacja polskiego numeru telefonu: 9 cyfr (opcjonalnie +48/0048/0), max 40 znaków', () => {
    expect(signupSchema.safeParse({ ...validSignup, phone: '12345' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, phone: '123456' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, phone: '12345678' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, phone: '1234567890' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, phone: '123-abc-789' }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, phone: '1'.repeat(41) }).success).toBe(false)

    expect(signupSchema.safeParse({ ...validSignup, phone: '123456789' }).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, phone: '+48 600-100-200' }).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, phone: '0048600100200' }).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, phone: '0600100200' }).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, phone: '+48 000 000 000' }).success).toBe(true)

    const tooShort = signupSchema.safeParse({ ...validSignup, phone: '12345' })
    const tooLong = signupSchema.safeParse({ ...validSignup, phone: '1'.repeat(41) })
    expect(issueKeys(tooShort)).toContain('validation.phone')
    expect(issueKeys(tooLong)).toContain('validation.phone')
  })
})

describe('klucze validation.phone/pesel (audyt komunikatów)', () => {
  it('pesel: osobny klucz formatu i osobny klucz reguły kolekcji', () => {
    const validation = (sharedPl as { validation: Record<string, string> }).validation
    expect(validation.pesel).toBeTruthy()
    expect(validation.peselNotCollected).toBeTruthy()
    expect(validation.peselNotCollected).toContain('nie zbiera')
    expect(validation.pesel).not.toBe(validation.peselNotCollected)
  })

  it('phone: osobny klucz za długiego numeru', () => {
    const validation = (sharedPl as { validation: Record<string, string> }).validation
    expect(validation.phone).toBeTruthy()
    expect(validation.phoneTooLong).toBeTruthy()
    expect(validation.phoneTooLong).toContain('40')
    expect(validation.phone).not.toBe(validation.phoneTooLong)
  })
})
