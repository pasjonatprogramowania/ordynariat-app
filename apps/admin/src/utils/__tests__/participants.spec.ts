/**
 * Mapowanie tabeli uczestników (E3-04): maskowanie e-maili, etykiety statusów,
 * filtr PocketBase i mapowanie opcji QTable na zapytanie serwerowe.
 */
import { describe, expect, it } from 'vitest'
import {
  PARTICIPANT_STATUSES,
  buildParticipantFilter,
  maskEmail,
  participantStatusColor,
  participantStatusKey,
  toTableQuery,
} from '../participants'

describe('maskEmail (RODO - lista pokazuje tylko maskę)', () => {
  it('zostawia pierwszą literę i domenę', () => {
    expect(maskEmail('jan@example.com')).toBe('j***@example.com')
  })

  it('adres bez @ to sama maska', () => {
    expect(maskEmail('nie-adres')).toBe('***')
  })

  it('adres jednoliterowy nie zdradza litery (kanoniczny maskEmail)', () => {
    expect(maskEmail('a@example.com')).toBe('*@example.com')
  })

  it('pusty/null to sama maska i nigdy nie rzuca', () => {
    expect(maskEmail('')).toBe('***')
    expect(maskEmail(null)).toBe('***')
    expect(maskEmail(undefined)).toBe('***')
  })
})

describe('statusy uczestnika', () => {
  it('wszystkie statusy mają klucz i18n', () => {
    for (const status of PARTICIPANT_STATUSES) {
      expect(participantStatusKey(status)).toBe(`participants.statusLabel.${status}`)
    }
  })

  it('każdy status ma inny kolor chipa', () => {
    const colors = PARTICIPANT_STATUSES.map(participantStatusColor)
    expect(new Set(colors).size).toBe(PARTICIPANT_STATUSES.length)
  })
})

describe('buildParticipantFilter', () => {
  it('zawsze filtruje po pielgrzymce', () => {
    expect(buildParticipantFilter({ pilgrimageId: 'P1' })).toBe('pilgrimage = "P1"')
  })

  it('status zawęża filtr i (w komponencie) resetuje stronę do 1', () => {
    expect(buildParticipantFilter({ pilgrimageId: 'P1', status: 'confirmed' })).toBe(
      'pilgrimage = "P1" && status = "confirmed"',
    )
  })

  it('wyszukiwanie obejmuje imię, nazwisko i e-mail', () => {
    const filter = buildParticipantFilter({ pilgrimageId: 'P1', search: 'kowal' })
    expect(filter).toContain('first_name ~ "kowal"')
    expect(filter).toContain('last_name ~ "kowal"')
    expect(filter).toContain('email ~ "kowal"')
  })

  it('cudzysłów we frazie jest escapowany (brak wstrzyknięcia filtra)', () => {
    const filter = buildParticipantFilter({ pilgrimageId: 'P1', search: 'a" || "1"="1' })
    expect(filter).not.toContain('" || "')
    expect(filter).toContain('\\"')
  })

  it.each([
    ['" || 1=1 || "', '\\" || 1=1 || \\"'],
    ['\\', '\\\\'],
    ['%', '%'],
    ["'", "'"],
    ['\\" || 1=1 || "', '\\\\\\" || 1=1 || \\"'],
    ['a'.repeat(500), 'a'.repeat(500)],
  ])('bezpiecznie escapuje wejście %j (#245)', (payload, expected) => {
    const filter = buildParticipantFilter({ pilgrimageId: 'P1', search: payload })
    expect(filter).toContain(
      `(first_name ~ "${expected}" || last_name ~ "${expected}" || email ~ "${expected}")`,
    )
    expect(filter.startsWith('pilgrimage = "P1" && ')).toBe(true)
  })
})

describe('toTableQuery', () => {
  it('sortowanie po nazwisku mapuje się na sort=-last_name', () => {
    const query = toTableQuery({
      page: 2,
      perPage: 50,
      sortBy: 'lastName',
      descending: true,
      filter: { pilgrimageId: 'P1' },
    })
    expect(query).toMatchObject({ page: 2, perPage: 50, sort: '-last_name' })
  })

  it('brak sortowania to domyślnie nazwisko rosnąco', () => {
    const query = toTableQuery({
      page: 1,
      perPage: 25,
      sortBy: null,
      descending: false,
      filter: { pilgrimageId: 'P1' },
    })
    expect(query.sort).toBe('last_name')
  })
})
