/**
 * Tabela uczestników (E3-04): stan w adresie URL, reset strony przy filtrach
 * i mapowanie na zapytanie serwerowe.
 */
import { describe, expect, it } from 'vitest'
import type { Paginated, Participant } from '@ordynariat/shared'
import {
  DEFAULT_PARTICIPANTS_TABLE,
  applyParticipantsTablePatch,
  tableStateFromQuery,
  tableStateToQuery,
  toTableQuery,
  pageSnapshotAfter,
} from '../participants'

const row = (id: string): Participant => ({
  id,
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '123456789',
  status: 'pending',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
})

const page = (items: Participant[]): Paginated<Participant> => ({
  items,
  page: 2,
  perPage: 25,
  totalItems: 30,
  totalPages: 2,
})

describe('stan tabeli w URL', () => {
  it('czyta stronę, rozmiar, sortowanie i filtry z adresu', () => {
    const state = tableStateFromQuery({
      page: '2',
      perPage: '50',
      sort: 'lastName',
      desc: '1',
      q: 'kowal',
      status: 'confirmed',
      group: 'g1',
    })

    expect(state).toEqual({
      page: 2,
      perPage: 50,
      sortBy: 'lastName',
      descending: true,
      search: 'kowal',
      status: 'confirmed',
      groupId: 'g1',
    })
  })

  it('niepoprawne parametry wracają do wartości domyślnych', () => {
    const state = tableStateFromQuery({
      page: '-3',
      perPage: '999',
      sort: 'nieznane',
      status: 'cokolwiek',
    })

    expect(state.page).toBe(1)
    expect(state.perPage).toBe(25)
    expect(state.sortBy).toBe('lastName')
    expect(state.status).toBeNull()
  })

  it('domyślny stan nie zaśmieca adresu', () => {
    expect(tableStateToQuery(DEFAULT_PARTICIPANTS_TABLE)).toEqual({})
  })

  it('zapisuje tylko wartości różne od domyślnych', () => {
    const query = tableStateToQuery({
      ...DEFAULT_PARTICIPANTS_TABLE,
      page: 3,
      perPage: 100,
      descending: true,
      status: 'waitlist',
    })

    expect(query).toEqual({ page: '3', perPage: '100', desc: '1', status: 'waitlist' })
  })
})

describe('zmiana filtra', () => {
  it('resetuje stronę do 1', () => {
    const state = { ...DEFAULT_PARTICIPANTS_TABLE, page: 4 }
    const next = applyParticipantsTablePatch(state, { status: 'confirmed' })
    expect(next.page).toBe(1)
    expect(next.status).toBe('confirmed')
  })

  it('zmiana strony nie resetuje filtrów ani nie wraca na 1', () => {
    const state = { ...DEFAULT_PARTICIPANTS_TABLE, status: 'confirmed' as const, page: 1 }
    const next = applyParticipantsTablePatch(state, { page: 2 })
    expect(next.page).toBe(2)
    expect(next.status).toBe('confirmed')
  })
})

describe('wynik pobrania strony', () => {
  it('błąd API zachowuje poprzednie dane i pokazuje komunikat', () => {
    const previous = { items: [row('u1')], total: 1, page: 1 }
    const snapshot = pageSnapshotAfter(previous, {
      ok: false,
      error: { kind: 'server', status: 500, message: 'Błąd serwera.', retryable: true },
    })

    expect(snapshot.items).toEqual(previous.items)
    expect(snapshot.total).toBe(1)
    expect(snapshot.error).toBe('Błąd serwera.')
    expect(snapshot.keptPrevious).toBe(true)
  })

  it('sukces podmienia stronę i czyści błąd', () => {
    const snapshot = pageSnapshotAfter(
      { items: [row('u1')], total: 1, page: 1 },
      { ok: true, data: page([row('u2')]) },
    )

    expect(snapshot.items.map((item) => item.id)).toEqual(['u2'])
    expect(snapshot.total).toBe(30)
    expect(snapshot.page).toBe(2)
    expect(snapshot.error).toBe('')
    expect(snapshot.keptPrevious).toBe(false)
  })
})

describe('zapytanie serwerowe', () => {
  it('strona 2 trafia do zapytania jako page=2', () => {
    const query = toTableQuery({
      page: 2,
      perPage: 50,
      sortBy: 'lastName',
      descending: false,
      filter: { pilgrimageId: 'P1' },
    })

    expect(query.page).toBe(2)
    expect(query.perPage).toBe(50)
  })

  it('sortowanie malejąco po nazwisku wysyła -lastName', () => {
    const query = toTableQuery({
      page: 1,
      perPage: 25,
      sortBy: 'lastName',
      descending: true,
      filter: { pilgrimageId: 'P1' },
    })

    expect(query.sort).toBe('-last_name')
  })

  it('filtr statusu zawęża zapytanie i zostaje po stronie serwera', () => {
    const query = toTableQuery({
      page: 1,
      perPage: 25,
      sortBy: 'status',
      descending: false,
      filter: { pilgrimageId: 'P1', status: 'confirmed', search: 'kowal' },
    })

    expect(query.filter).toContain('pilgrimage = "P1"')
    expect(query.filter).toContain('status = "confirmed"')
    expect(query.filter).toContain('last_name ~ "kowal"')
  })
})
