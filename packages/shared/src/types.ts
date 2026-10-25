/**
 * Typy domenowe - zgodne z `docs/architecture/model-danych.md`.
 *
 * KONTRAKT: nazwy pól w bazie PocketBase są snake_case (`first_name`, `is_published`),
 * a tutaj camelCase. Mapowanie jest jawne, per kolekcja, w `packages/shared/src/mappers/`.
 *
 * Wartości słownikowe w bazie są po angielsku, etykiety polskie żyją w locale.
 */

export type UserRole = 'user' | 'admin'
export type PilgrimageStatus = 'draft' | 'published' | 'archived'
export type ParticipantStatus = 'pending' | 'confirmed' | 'waitlist' | 'cancelled'
export type EventType = 'departure' | 'mass' | 'meal' | 'rest' | 'prayer' | 'transport' | 'other'
export type FavoriteItemType = 'song' | 'prayer'
export type AccessLogAction =
  | 'list_participants'
  | 'view_participant'
  | 'export_participants'
  | 'export_own_data'
  | 'delete_data'
export type ShirtSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL'
export type EmailTemplate = 'otp' | 'enrollment_confirmation' | 'reminder'
export type EmailStatus = 'queued' | 'sent' | 'failed'

export interface User {
  id: string
  email: string
  name?: string
  phone?: string
  role: UserRole
  activePilgrimage?: string
  consentMarketing: boolean
  lastLoginAt?: string
}

export interface Pilgrimage {
  id: string
  name: string
  slug: string
  edition: number
  startDate: string
  endDate: string
  description?: string
  heroImage?: string
  status: PilgrimageStatus
  enrollmentOpen: boolean
  enrollmentOpensAt?: string
  enrollmentClosesAt?: string
  capacity?: number
  contactName?: string
  contactPhone?: string
  contactEmail?: string
  privacyPolicyUrl?: string
  collectPesel: boolean
  retentionMonths: number
  icalToken?: string
}

export interface Group {
  id: string
  pilgrimage: string
  name: string
  leaderName?: string
  leaderPhone?: string
  color?: string
  capacity?: number
  sortOrder?: number
}

export interface Participant {
  id: string
  pilgrimage: string
  user?: string
  group?: string
  firstName: string
  lastName: string
  email: string
  phone: string
  birthDate?: string
  pesel?: string
  address?: string
  shirtSize?: ShirtSize
  healthNotes?: string
  emergencyContactName?: string
  emergencyContactPhone?: string
  status: ParticipantStatus
  notes?: string
  consentProcessing: boolean
  consentHealth: boolean
  consentImage: boolean
  consentVersion?: string
  consentAt?: string
  consentIpHash?: string
  /** Znaczniki czasu z bazy - potrzebne do wykrycia konfliktu edycji. */
  createdAt?: string
  updatedAt?: string
}

export interface SongLine {
  text: string
  chords: string
}

export interface Song {
  id: string
  pilgrimage: string
  slug: string
  title: string
  author?: string
  category?: string
  tags?: string[]
  lines: SongLine[]
  sortOrder?: number
  isPublished: boolean
}

export interface Prayer {
  id: string
  pilgrimage: string
  slug: string
  title: string
  category?: string
  subtitle?: string
  body: string
  sortOrder?: number
  isPublished: boolean
}

export interface PlanDay {
  id: string
  pilgrimage: string
  date: string
  dayNumber: number
  title?: string
  route?: string
  isPublished: boolean
}

/**
 * Alias nazwy używanej w epiku (`Day`, F-12) - ten sam typ, żeby aplikacje
 * nie definiowały drugiej kopii modelu dnia planu.
 */
export type Day = PlanDay

export interface PilgrimageEvent {
  id: string
  pilgrimage: string
  day: string
  slug: string
  title: string
  type: EventType
  startsAt: string
  endsAt?: string
  placeName?: string
  address?: string
  lat?: number
  lng?: number
  description?: string
  tips?: string[]
  groups?: string[]
  contactName?: string
  contactRole?: string
  contactPhone?: string
  sortOrder?: number
}

export interface MapPoint {
  id: string
  pilgrimage: string
  name: string
  description?: string
  lat: number
  lng: number
  category?: string
  distanceKm?: number
  isPublished: boolean
}

export interface UserPoint {
  id: string
  user: string
  pilgrimage: string
  name: string
  lat: number
  lng: number
  note?: string
}

export interface Favorite {
  id: string
  user: string
  pilgrimage: string
  itemType: FavoriteItemType
  itemId: string
}

export interface PushSubscription {
  id: string
  user: string
  pilgrimage?: string
  endpoint: string
  p256dh: string
  auth: string
  userAgent?: string
}

export interface AccessLog {
  id: string
  user?: string
  pilgrimage?: string
  action: AccessLogAction
  recordCount?: number
  created?: string
}

export interface EmailMessage {
  id: string
  to: string
  template: EmailTemplate
  status: EmailStatus
  error?: string
  attempts: number
  pilgrimage?: string
  created?: string
}

/** Dane zmieniane przez uczestnika w "Moje konto" (F-11) - pola wg modelu danych. */
export interface ParticipantEdit {
  phone?: string
  shirtSize?: ShirtSize | null
  healthNotes?: string | null
  emergencyContactName?: string | null
  emergencyContactPhone?: string | null
}

/** Pola, które organizator może zmienić w panelu (E3-05). */
export interface ParticipantAdminEdit extends ParticipantEdit {
  status?: ParticipantStatus
  groupId?: string | null
  notes?: string | null
}

/**
 * Wynik logowania (F-07/F-08) - token, rekord użytkownika i wygaśnięcie sesji.
 * `expiresAt` jest wyliczany z payloadu JWT po stronie klienta.
 */
export interface AuthSession {
  token: string
  user: User
  expiresAt: string | null
}

/* ------------------------------------------------------------------ */
/* Warstwa wyniku - jedyny typ zwracany przez repozytoria (ADR-0002).  */
/* ------------------------------------------------------------------ */

export type AppErrorKind =
  'network' | 'timeout' | 'unauthorized' | 'forbidden' | 'validation' | 'server' | 'unknown'

export interface AppErrorDetail {
  /** Nazwa pola z formularza albo ścieżka rekordu. */
  path: string
  /** Klucz i18n komunikatu (`validation.*`, `errors.*`). */
  messageKey: string
}

export interface AppError {
  kind: AppErrorKind
  /** Komunikat gotowy do pokazania użytkownikowi (po polsku). */
  message: string
  status?: number
  retryable: boolean
  details?: ReadonlyArray<AppErrorDetail>
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

export interface Paginated<T> {
  items: T[]
  page: number
  perPage: number
  totalItems: number
  totalPages: number
}

export interface ListQuery {
  page?: number
  perPage?: number
  sort?: string
  filter?: string
  search?: string
}

/* ------------------------------------------------------------------ */
/* RODO: retencja, wnioski osób, zdarzenia bezpieczeństwa (R-03/R-04)  */
/* ------------------------------------------------------------------ */

export type RetentionStatus = 'planned' | 'approved' | 'executed' | 'cancelled'

export interface RetentionScope {
  pilgrimageIds: string[]
  participantIds: string[]
  accessLogIds: string[]
  emailMessageIds: string[]
  participantCount: number
  accessLogCount: number
  emailMessageCount: number
  oldestRecordAt: string | null
  newestRecordAt: string | null
  warnings: string[]
}

export interface RetentionReport {
  id: string
  plannedFor: string
  scopeHash: string
  recordCount: number
  anonymizedCount: number
  scopes: RetentionScope
  status: RetentionStatus
  executedAt: string | null
  executedBy: string | null
}

export type DataRequestKind = 'access' | 'rectification' | 'export' | 'erasure' | 'restriction' | 'objection'

export type DataRequestStatus = 'open' | 'done' | 'overdue'

export interface DataRequest {
  id: string
  user?: string
  kind: DataRequestKind
  receivedAt: string
  dueAt: string
  status: DataRequestStatus
  evidenceUrl?: string
  notes?: string
}

export type SecurityEventType = 'otp_abuse' | 'otp_lockout' | 'rate_limit' | 'incident'

export interface SecurityEvent {
  id: string
  type: SecurityEventType
  emailMasked: string
  ipHash: string
  count: number
  windowSeconds: number
  occurredAt: string
  details?: string
}

/** Dane zwracane przez `exportMyData` (bez tokenów i sekretów). */
export interface GdprExport {
  exportedAt: string
  formatVersion: 1
  subject: 'user'
  user: Record<string, unknown>
  participants: Record<string, unknown>[]
  favorites: Record<string, unknown>[]
  userPoints: Record<string, unknown>[]
  pushSubscriptions: Record<string, unknown>[]
  accessLogs: Record<string, unknown>[]
  thirdPartyNotice: string
}
