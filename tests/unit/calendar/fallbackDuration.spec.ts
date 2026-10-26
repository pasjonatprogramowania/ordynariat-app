/**
 * Spójność reguły czasu trwania wydarzenia bez końca (E5, C-02):
 * serwer (`FALLBACK_DURATION_MINUTES` w `apps/api/hooks/lib/ical.js`)
 * i klient (`EVENT_FALLBACK_DURATION_MINUTES` z `@ordynariat/shared`)
 * muszą wskazywać tę samą wartość. Test kończy się błędem,
 * gdy którakolwiek wartość się zmieni.
 */
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { EVENT_FALLBACK_DURATION_MINUTES } from '@ordynariat/shared'

const require = createRequire(import.meta.url)
const ical = require('../../../apps/api/hooks/lib/ical.js') as {
  FALLBACK_DURATION_MINUTES: number
}

describe('spójność czasu trwania wydarzenia (E5, C-02)', () => {
  it('stała klienta wynosi 60 minut', () => {
    expect(EVENT_FALLBACK_DURATION_MINUTES).toBe(60)
  })

  it('stała serwera wynosi 60 minut', () => {
    expect(ical.FALLBACK_DURATION_MINUTES).toBe(60)
  })

  it('serwer i klient używają tej samej wartości', () => {
    expect(ical.FALLBACK_DURATION_MINUTES).toBe(EVENT_FALLBACK_DURATION_MINUTES)
  })
})
