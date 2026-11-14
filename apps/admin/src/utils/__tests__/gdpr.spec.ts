/** Safari/WebKit nie parsuje dat PocketBase ze spacją - `daysLeft` musi je normalizować. */
import { describe, expect, it } from 'vitest'
import { daysLeft } from '../gdpr'

describe('daysLeft', () => {
  it('liczy termin dla znacznika PocketBase ze spacją zamiast T', () => {
    const now = Date.parse('2026-08-20T08:00:00.000Z')
    expect(daysLeft('2026-08-12 08:00:00.000Z', now)).toBe(22)
  })

  it('zły format traktuje jak po terminie', () => {
    expect(daysLeft('nie-data')).toBe(0)
  })
})
