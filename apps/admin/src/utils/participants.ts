/**
 * Logika tabeli uczestników: maskowanie e-maili, etykiety statusów,
 * filtr PocketBase i mapowanie opcji QTable na zapytanie API.
 *
 * Czyste funkcje bez zależności od Vue - testowane w izolacji.
 * Pełny adres e-mail nigdy nie trafia do widoku listy (RODO, ADR-0010 § 6).
 */
import type { ParticipantStatus } from '@ordynariat/shared'

/** Statusy w kolejności wyświetlania w filtrze. */
export const PARTICIPANT_STATUSES: readonly ParticipantStatus[] = [
  'pending',
  'confirmed',
  'waitlist',
  'cancelled',
]

/** Klucz i18n etykiety statusu (`participants.statusLabel.*`). */
export const participantStatusKey = (status: ParticipantStatus): string =>
  `participants.statusLabel.${status}`

/** Kolor chipa statusu (paleta Quasara, bez własnego CSS). */
export const participantStatusColor = (status: ParticipantStatus): string => {
  switch (status) {
    case 'confirmed':
      return 'positive'
    case 'pending':
      return 'warning'
    case 'waitlist':
      return 'info'
    case 'cancelled':
      return 'negative'
  }
}

/**
 * Maskowanie e-maila do listy: `j***@example.com`.
 * Krótka nazwa (< 2 znaki) i brak `@` zwracają samą maskę domeny.
 */
export const maskEmail = (email: string): string => {
  const at = email.indexOf('@')
  if (at < 0) return '***'
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  const first = local.length > 0 ? local[0] : ''
  return `${first}***@${domain}`
}

export interface ParticipantFilterInput {
  pilgrimageId: string
  status?: ParticipantStatus | null
  groupId?: string | null
  search?: string | null
}

/** Escapowanie cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/"/g, '\\"')

/**
 * Filtr PocketBase: zawsze po pielgrzymce, opcjonalnie po statusie,
 * grupie i frazie (imię/nazwisko/e-mail, `~` = zawiera, bez wielkości liter).
 */
export const buildParticipantFilter = (input: ParticipantFilterInput): string => {
  const parts = [`pilgrimage = "${esc(input.pilgrimageId)}"`]
  if (input.status) parts.push(`status = "${input.status}"`)
  if (input.groupId) parts.push(`group = "${esc(input.groupId)}"`)
  const search = input.search?.trim()
  if (search) {
    const q = esc(search)
    parts.push(`(first_name ~ "${q}" || last_name ~ "${q}" || email ~ "${q}")`)
  }
  return parts.join(' && ')
}

export interface ParticipantsTableQuery {
  page: number
  perPage: number
  sort: string
  filter: string
}

const PARTICIPANT_SORT_FIELDS: Record<string, string> = {
  lastName: 'last_name',
  firstName: 'first_name',
  status: 'status',
  phone: 'phone',
  email: 'email',
}

/**
 * Mapowanie stanu QTable na zapytanie API.
 * Pusta kolumna sortowania = domyślnie po nazwisku; kierunek malejący = `-pole`.
 */
export const toTableQuery = (options: {
  page: number
  perPage: number
  sortBy: string | null
  descending: boolean
  filter: ParticipantFilterInput
}): ParticipantsTableQuery => ({
  page: options.page,
  perPage: options.perPage,
  sort: options.sortBy
    ? `${options.descending ? '-' : ''}${PARTICIPANT_SORT_FIELDS[options.sortBy] ?? options.sortBy}`
    : 'last_name',
  filter: buildParticipantFilter(options.filter),
})
