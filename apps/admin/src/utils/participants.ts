/**
 * Logika tabeli uczestników: maskowanie e-maili, etykiety statusów,
 * filtr PocketBase i mapowanie opcji QTable na zapytanie API.
 *
 * Czyste funkcje bez zależności od Vue - testowane w izolacji.
 * Pełny adres e-mail nigdy nie trafia do widoku listy (RODO, ADR-0010 § 6).
 */
import type {
  AppError,
  Paginated,
  Participant,
  ParticipantAdminEdit,
  ParticipantStatus,
  Result,
  ShirtSize,
} from '@ordynariat/shared'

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

/**
 * Mapowanie stanu QTable na zapytanie API.
 * Pusta kolumna sortowania = domyślnie po nazwisku; kierunek malejący = `-pole`.
 */
/** Kolumny tabeli (camelCase) → pola API PocketBase (snake_case). */
const SORT_FIELD: Readonly<Record<string, string>> = {
  lastName: 'last_name',
  firstName: 'first_name',
  status: 'status',
  created: 'created',
}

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
    ? `${options.descending ? '-' : ''}${SORT_FIELD[options.sortBy] ?? options.sortBy}`
    : 'last_name',
  filter: buildParticipantFilter(options.filter),
})

/* ------------------------------------------------------------------ */
/* Formularz edycji organizatora (E3-05)                               */
/* ------------------------------------------------------------------ */

export const SHIRT_SIZES: readonly ShirtSize[] = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']

/** Wartości formularza edycji - stringi z pól tekstowych, bez `undefined`. */
export interface ParticipantAdminForm {
  status: ParticipantStatus
  groupId: string | null
  phone: string
  shirtSize: ShirtSize | null
  healthNotes: string
  emergencyContactName: string
  emergencyContactPhone: string
  notes: string
}

export const toParticipantForm = (participant: Participant): ParticipantAdminForm => ({
  status: participant.status,
  groupId: participant.group ?? null,
  phone: participant.phone,
  shirtSize: participant.shirtSize ?? null,
  healthNotes: participant.healthNotes ?? '',
  emergencyContactName: participant.emergencyContactName ?? '',
  emergencyContactPhone: participant.emergencyContactPhone ?? '',
  notes: participant.notes ?? '',
})

const normalizeText = (value: string): string | null => {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * Różnica formularza i rekordu: tylko zmienione pola trafiają do PATCH-a.
 * `null` w patchu czyści pole w bazie.
 */
export const buildParticipantAdminPatch = (
  original: Participant,
  form: ParticipantAdminForm,
): ParticipantAdminEdit => {
  const patch: ParticipantAdminEdit = {}
  if (form.status !== original.status) patch.status = form.status
  if ((form.groupId ?? null) !== (original.group ?? null)) patch.groupId = form.groupId ?? null
  const phone = form.phone.trim()
  if (phone !== original.phone) patch.phone = phone
  if ((form.shirtSize ?? null) !== (original.shirtSize ?? null)) patch.shirtSize = form.shirtSize ?? null
  const healthNotes = normalizeText(form.healthNotes)
  if (healthNotes !== (original.healthNotes ?? null)) patch.healthNotes = healthNotes
  const emergencyName = normalizeText(form.emergencyContactName)
  if (emergencyName !== (original.emergencyContactName ?? null)) patch.emergencyContactName = emergencyName
  const emergencyPhone = normalizeText(form.emergencyContactPhone)
  if (emergencyPhone !== (original.emergencyContactPhone ?? null))
    patch.emergencyContactPhone = emergencyPhone
  const notes = normalizeText(form.notes)
  if (notes !== (original.notes ?? null)) patch.notes = notes
  return patch
}

/** Nazwa pola z API (snake_case) -> nazwa pola formularza. */
const SERVER_FIELD_BY_FORM: Record<string, keyof ParticipantAdminForm> = {
  status: 'status',
  group: 'groupId',
  phone: 'phone',
  shirt_size: 'shirtSize',
  health_notes: 'healthNotes',
  emergency_contact_name: 'emergencyContactName',
  emergency_contact_phone: 'emergencyContactPhone',
  notes: 'notes',
}

/** Mapuje pole z odpowiedzi 422 na pole formularza; nieznane pole -> `null`. */
export const formFieldFromServer = (field: string): keyof ParticipantAdminForm | null =>
  SERVER_FIELD_BY_FORM[field] ?? null

export type ParticipantEditErrorKind = 'conflict' | 'forbidden' | 'validation' | 'other'

/** Klasyfikacja błędu zapisu: 409 = konflikt, 403 = brak uprawnień, 422 = pola. */
export const participantEditErrorKind = (error: AppError): ParticipantEditErrorKind => {
  if (error.status === 409) return 'conflict'
  if (error.status === 403 || error.kind === 'forbidden') return 'forbidden'
  if (error.kind === 'validation') return 'validation'
  return 'other'
}

/** PESEL pokazujemy wyłącznie w pielgrzymce, która go zbiera (ADR-0010 § 2). */
export const showsPesel = (collectPesel: boolean | undefined, pesel: string | undefined): boolean =>
  Boolean(collectPesel && pesel)

/* ------------------------------------------------------------------ */
/* Wynik pobrania strony tabeli (E3-04)                                */
/* ------------------------------------------------------------------ */

export interface ParticipantsPageSnapshot {
  items: Participant[]
  total: number
  page: number
  error: string
  keptPrevious: boolean
}

/**
 * Po błędzie API zostają poprzednie dane i komunikat - nigdy pusta tabela.
 * Sukces podmienia stronę i czyści błąd.
 */
export const pageSnapshotAfter = (
  current: { items: Participant[]; total: number; page: number },
  result: Result<Paginated<Participant>>,
): ParticipantsPageSnapshot => {
  if (!result.ok) {
    return {
      items: current.items,
      total: current.total,
      page: current.page,
      error: result.error.message,
      keptPrevious: current.items.length > 0,
    }
  }
  return {
    items: result.data.items,
    total: result.data.totalItems,
    page: result.data.page,
    error: '',
    keptPrevious: false,
  }
}

/* ------------------------------------------------------------------ */
/* Stan tabeli w adresie URL (E3-04)                                   */
/* ------------------------------------------------------------------ */

export interface ParticipantsTableState {
  page: number
  perPage: number
  sortBy: string
  descending: boolean
  search: string
  status: ParticipantStatus | null
  groupId: string | null
}

export const DEFAULT_PARTICIPANTS_TABLE: ParticipantsTableState = {
  page: 1,
  perPage: 25,
  sortBy: 'lastName',
  descending: false,
  search: '',
  status: null,
  groupId: null,
}

const first = (value: unknown): string => {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

const positiveInt = (value: string, fallback: number): number => {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

const SORTABLE = new Set(['lastName', 'firstName', 'status', 'created'])

/** Odczyt stanu tabeli z `route.query` - złe wartości wracają do domyślnych. */
export const tableStateFromQuery = (query: Record<string, unknown>): ParticipantsTableState => {
  const perPage = positiveInt(first(query.perPage), DEFAULT_PARTICIPANTS_TABLE.perPage)
  const status = first(query.status)
  const sortBy = first(query.sort)
  return {
    page: positiveInt(first(query.page), 1),
    perPage: perPage === 50 || perPage === 100 ? perPage : 25,
    sortBy: SORTABLE.has(sortBy) ? sortBy : DEFAULT_PARTICIPANTS_TABLE.sortBy,
    descending: first(query.desc) === '1',
    search: first(query.q),
    status: PARTICIPANT_STATUSES.find((item) => item === status) ?? null,
    groupId: first(query.group) || null,
  }
}

/** Zapis stanu tabeli do `route.query`; wartości domyślne nie zaśmiecają adresu. */
export const tableStateToQuery = (state: ParticipantsTableState): Record<string, string> => {
  const query: Record<string, string> = {}
  if (state.page > 1) query.page = String(state.page)
  if (state.perPage !== DEFAULT_PARTICIPANTS_TABLE.perPage) query.perPage = String(state.perPage)
  if (state.sortBy !== DEFAULT_PARTICIPANTS_TABLE.sortBy) query.sort = state.sortBy
  if (state.descending) query.desc = '1'
  if (state.search.trim()) query.q = state.search.trim()
  if (state.status) query.status = state.status
  if (state.groupId) query.group = state.groupId
  return query
}

/** Zmiana filtra zawsze wraca na pierwszą stronę (E3-04 § 3). */
export const applyParticipantsTablePatch = (
  state: ParticipantsTableState,
  patch: Partial<ParticipantsTableState>,
): ParticipantsTableState => {
  const filterChanged = 'search' in patch || 'status' in patch || 'groupId' in patch
  return { ...state, ...patch, ...(filterChanged ? { page: 1 } : {}) }
}
