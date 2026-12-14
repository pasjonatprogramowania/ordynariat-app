/**
 * Typy domenowe - zgodne z `docs/architecture/model-danych.md`.
 *
 * KONTRAKT: nazwy pól w bazie PocketBase są snake_case (`first_name`, `is_published`),
 * a tutaj camelCase. Mapowanie jest jawne, per kolekcja, w `packages/shared/src/mappers/`.
 *
 * Wartości słownikowe w bazie są po angielsku, etykiety polskie żyją w locale.
 */
import type { ContentProvenance } from './provenance.js'
import type { EncryptedFileMeta } from './crypto/chatCrypto.js'
import type { AppFeatureId } from './features.js'

export type UserRole = 'user' | 'admin' | 'opiekun'
export type PilgrimageStatus = 'draft' | 'published' | 'archived'
export type ParticipantStatus = 'pending' | 'confirmed' | 'waitlist' | 'cancelled'
export type EventType = 'departure' | 'mass' | 'meal' | 'rest' | 'prayer' | 'transport' | 'other'
export type FavoriteItemType = 'song' | 'prayer'
export type ConsentSource = 'web' | 'paper'
export type ConsentType = 'processing' | 'health_data' | 'photo' | 'other'
export type AccessLogAction =
  | 'list_participants'
  | 'view_participant'
  | 'update_participant'
  | 'export_participants'
  | 'export_own_data'
  | 'delete_data'
  | 'delete_user'
  | 'create_participant'
  | 'create_user'
  | 'create_pilgrimage'
  | 'update_pilgrimage'
  | 'archive_pilgrimage'
  | 'remove_pilgrimage'
  | 'create_group'
  | 'update_group'
  | 'remove_group'
  | 'assign_group'
  | 'create_song'
  | 'update_song'
  | 'remove_song'
  | 'create_prayer'
  | 'update_prayer'
  | 'remove_prayer'
  | 'create_day'
  | 'update_day'
  | 'remove_day'
  | 'create_event'
  | 'update_event'
  | 'remove_event'
  | 'publish_plan'
  | 'create_map_point'
  | 'update_map_point'
  | 'remove_map_point'
  | 'grant_role'
  | 'revoke_role'
  | 'change_email'
  | 'export_consents'
  | 'create_consent'
  | 'request_deletion'
  | 'access_log.view'
export type ShirtSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL'
export type EmailTemplate = 'otp' | 'enrollment_confirmation' | 'reminder'
export type EmailStatus = 'queued' | 'sent' | 'failed'
export type FeedbackSource = 'song_report' | 'anonymous_survey'
export type FeedbackCategory =
  | 'pilgrimage_opinion'
  | 'app_bug'
  | 'content_error'
  | 'map_issue'
  | 'schedule_issue'
  | 'login_issue'
  | 'accessibility'
  | 'suggestion'
  | 'complaint'
  | 'song_report'
  | 'other'
export type University = 'wat' | 'law' | 'awl' | 'amw' | 'umed' | 'other' | 'not_specified'
export type Gender = 'female' | 'male' | 'other' | 'not_specified'
export type AgeRange =
  'under_18' | '18_24' | '25_34' | '35_44' | '45_54' | '55_64' | '65_plus' | 'not_specified'

export interface User {
  id: string
  email: string
  name?: string
  phone?: string
  role: UserRole
  activePilgrimage?: string
  /** Pielgrzymka przypisana ręcznie przez superadministratora. */
  assignedPilgrimage?: string
  /** Grupa, której opiekunem jest użytkownik roli `opiekun` (ADR-0042). */
  guardianGroup?: string
  /** Widzi wszystkie pielgrzymki; docelowo jedno konto w systemie. */
  isSuperadmin?: boolean
  consentMarketing: boolean
  lastLoginAt?: string
  createdAt?: string
  updatedAt?: string
}

/** Wiersz tabeli użytkowników w panelu (E3-11). */
export interface AdminUser extends User {
  registrationsCount: number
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
  /** Wersja rekordu - wykrywanie konfliktu edycji (A-15). */
  updatedAt?: string
}

/**
 * Publiczny podzbiór pielgrzymki dla formularza zapisu gościa (PR-01).
 * Endpoint publiczny nie zwraca danych kontaktowych organizatora ani tokenu ICS.
 */
export interface PublicPilgrimage {
  id: string
  name: string
  slug: string
  startDate: string
  endDate: string
  enrollmentOpen: boolean
  enrollmentOpensAt?: string
  enrollmentClosesAt?: string
  privacyPolicyUrl?: string
}

export interface Group {
  id: string
  pilgrimage: string
  name: string
  leaderName?: string
  leaderPhone?: string
  /** Opiekun jako link do uczestnika tej pielgrzymki (ADR-0041). */
  leaderParticipantId?: string | null
  color?: string
  capacity?: number
  sortOrder?: number
  /** Wyłączone funkcje aplikacji dla tej grupy (ADR-0093); pusta lista = wszystko włączone. */
  disabledFeatures?: AppFeatureId[]
  updatedAt?: string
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
  /** Jednostka wojskowa - wymagana przy samodzielnym zapisie; brak w rekordach historycznych. */
  militaryUnit?: string
  /** Stopień wojskowy - wymagany przy samodzielnym zapisie; brak w rekordach historycznych. */
  rank?: string
  /** Stanowisko służbowe - wymagane przy samodzielnym zapisie; brak w rekordach historycznych. */
  position?: string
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
  consentSource?: ConsentSource
  /** Własna nazwa typu zgody `other` (E3-14); pusta = brak zgody własnej. */
  consentCustomType?: string
  consentIpHash?: string
  deletionRequestedAt?: string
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
  /** @deprecated Użyj `provenance.authorText`; pole zostaje dla zgodności UI. */
  author?: string
  category?: string
  tags?: string[]
  /** Link do zweryfikowanego wykonania na YouTube; brak = UI pokazuje wyszukiwanie. */
  youtubeUrl?: string
  lines: SongLine[]
  sortOrder?: number
  isPublished: boolean
  provenance?: ContentProvenance
  updatedAt?: string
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
  provenance?: ContentProvenance
  updatedAt?: string
}

export interface PlanDay {
  id: string
  pilgrimage: string
  date: string
  dayNumber: number
  title?: string
  route?: string
  isPublished: boolean
  updatedAt?: string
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
  updatedAt?: string
}

export interface MapPoint {
  id: string
  pilgrimage: string
  name: string
  description?: string
  lat: number
  lng: number
  /** Wolny tekst - własne typy organizatora, NIE select w bazie (ADR-0037). */
  category?: string
  icon?: string
  isPublished: boolean
  updatedAt?: string
}

/**
 * Trasa między dwoma punktami mapy (ADR-0037).
 * Kontrakt dla UI: `from`/`to` to ID rekordów `map_points` z tej samej pielgrzymki.
 */
export interface MapRoute {
  id: string
  pilgrimage: string
  name: string
  description?: string
  /** ID punktu początkowego (`map_points`). */
  from: string
  /** ID punktu końcowego (`map_points`). */
  to: string
  isPublished: boolean
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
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

/** Osoba/ kontakt wielokrotnego użytku w obrębie pielgrzymki (panel). */
export interface Person {
  id: string
  pilgrimage: string
  name: string
  role?: string
  phone?: string
  email?: string
  notes?: string
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
}

/** Dokument pielgrzymki (PDF lub link) - widoczny dla przypisanego pielgrzyma.
 * `file` to nazwa pliku w storage PocketBase (ADR-0038); `fileUrl` zostaje
 * jako fallback dla linku zewnętrznego. */
export interface PilgrimageDocument {
  id: string
  pilgrimage: string
  name: string
  description?: string
  file?: string
  fileUrl?: string
  sortOrder?: number
  isPublished: boolean
  createdAt?: string
  updatedAt?: string
}

/** Kategoria nagrań (ADR-0069). Pusta `pilgrimage` = kategoria wspólna dla wszystkich pielgrzymek. */
export interface RecordingCategory {
  id: string
  pilgrimage?: string
  name: string
  description?: string
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
}

/** Link do zasobu zewnętrznego (dysk) per grupa (ADR-0068). `groups` puste = wszyscy w pielgrzymce. */
export interface DriveLink {
  id: string
  pilgrimage: string
  description: string
  url: string
  groups: string[]
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
}

/** Status konwersji nagrania (ADR-0069). Odtwarzane jest tylko `ready`. */
export type RecordingStatus = 'pending' | 'processing' | 'ready' | 'failed'

/** Nagranie (ADR-0069). `audio` to nazwa pliku m4a; URL składa API-klient. */
export interface Recording {
  id: string
  category: string
  title: string
  description?: string
  sortOrder?: number
  audio?: string
  durationS?: number
  sizeBytes?: number
  status: RecordingStatus
  error?: string
  createdAt?: string
  updatedAt?: string
}

/** Ogłoszenie pielgrzymki - treść publiczna po publikacji.
 * `image`/`file` to nazwy plików w storage PocketBase (ADR-0038);
 * `imageUrl`/`fileUrl` zostają jako fallback dla linków zewnętrznych. */
export interface NewsItem {
  id: string
  pilgrimage: string
  title: string
  body: string
  excerpt?: string
  image?: string
  imageUrl?: string
  file?: string
  fileUrl?: string
  linkUrl?: string
  linkTitle?: string
  isPublished: boolean
  publishedAt?: string
  authorName?: string
  authorRole?: string
  authorPhone?: string
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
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
  /** Wersja tekstu zgody na powiadomienia (E5, C-02). */
  consentVersion: string
  /** Data wyrażenia zgody, ISO (E5, C-02). */
  consentAt: string
}

export interface AccessLog {
  id: string
  user?: string
  pilgrimage?: string
  action: AccessLogAction
  recordCount?: number
  details?: string
  created?: string
  /** Z pola `expand` PocketBase - pełny adres wyłącznie do zamaskowania w widoku. */
  actorEmail?: string
  actorEmailMasked?: string
  pilgrimageName?: string
}

/** Wpis rejestru zgód (E3-14) - metadane zgody, bez danych o zdrowiu. */
export interface ConsentEntry {
  id: string
  participantId: string
  participantName: string
  /** Relacja uczestnika do konta użytkownika (`participants.user`, pusty = zapis papierowy). */
  userId: string | null
  type: ConsentType
  /** Własna nazwa typu dla `other` (z `consent_custom_type`); `null` dla typów stałych. */
  customType: string | null
  textVersion: string
  acceptedAt: string
  source: ConsentSource
  acceptedByEmailMasked: string | null
}

/** Wniosek o usunięcie danych - liczony od `deletionRequestedAt` (30 dni). */
export interface DeletionRequest {
  participantId: string
  participantName: string
  requestedAt: string
  daysLeft: number
  overdue: boolean
}

/** Stan systemu na ekranie statusu (E3-12). */
export interface SystemStatus {
  apiHealthy: boolean
  migrationVersion: string
  pilgrimagesCount: number
  participantsCount: number
  lastBackupAt: string | null
  lastBackupSizeBytes: number | null
  diskFreePercent: number | null
  adminAppVersion: string
}

/** Zapytanie tabeli serwerowej panelu (E3-04/E3-11). */
export interface TableQuery {
  page: number
  perPage: number
  sortBy: string | null
  sortDesc: boolean
  search: string
  status?: ParticipantStatus
  groupId?: string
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

/**
 * Anonimowa opinia lub zgłoszenie błędu w pieśni (feedback).
 *
 * KONTRAKT: brak relacji do użytkownika i pielgrzymki - kolekcja nie przechowuje
 * danych pozwalających powiązać opinię z osobą (RODO, ADR-0010).
 */
export interface Feedback {
  id: string
  source: FeedbackSource
  category: FeedbackCategory
  message: string
  songSlug?: string
  songTitle?: string
  university?: University
  universityOther?: string
  gender?: Gender
  age?: AgeRange
  createdAt?: string
  updatedAt?: string
}

/** Dane wysyłane przy tworzeniu opinii (camelCase, mapowanie w maperze). */
export interface FeedbackInput {
  source: FeedbackSource
  category: FeedbackCategory
  message: string
  songSlug?: string
  songTitle?: string
  university?: University
  universityOther?: string
  gender?: Gender
  age?: AgeRange
}

/** Przełącznik anonimowych opinii ustawiany przez administratora w panelu. */
export interface FeedbackSettings {
  anonymousEnabled: boolean
}

/** Dane zmieniane przez uczestnika w "Moje konto" (F-11) - pola wg modelu danych. */
export interface ParticipantEdit {
  phone?: string
  shirtSize?: ShirtSize | null
  healthNotes?: string | null
  emergencyContactName?: string | null
  emergencyContactPhone?: string | null
}

/** Pola, które organizator może zmienić w panelu (E3-05, E3-14). */
export interface ParticipantAdminEdit extends ParticipantEdit {
  status?: ParticipantStatus
  groupId?: string | null
  notes?: string | null
  /** Powiązanie z kontem użytkownika (funkcja uczestnika, ADR-0044). */
  userId?: string | null
  // Pola z formularza zapisu (edycja organizatora):
  firstName?: string
  lastName?: string
  email?: string
  birthDate?: string | null
  militaryUnit?: string
  rank?: string
  position?: string
  consentProcessing?: boolean
  consentHealth?: boolean
  consentImage?: boolean
  consentVersion?: string
  consentSource?: ConsentSource
  consentCustomType?: string
  deletionRequestedAt?: string | null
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
  /** Oryginalny komunikat z serwera (np. PocketBase), jeśli dostępny. */
  serverMessage?: string
  status?: number
  retryable: boolean
  details?: ReadonlyArray<AppErrorDetail>
}

export type Result<T> = { ok: true; data: T; stale?: boolean } | { ok: false; error: AppError }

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
  chatMessages?: Record<string, unknown>[]
  chatReactions?: Record<string, unknown>[]
  chatPolls?: Record<string, unknown>[]
  chatPollVotes?: Record<string, unknown>[]
  chatPins?: Record<string, unknown>[]
  chatRoomPrefs?: Record<string, unknown>[]
  chatDirectRooms?: Record<string, unknown>[]
  chatAttendanceEntries?: Record<string, unknown>[]
  chatAttendanceChecks?: Record<string, unknown>[]
  chatPushOutbox?: Record<string, unknown>[]
  thirdPartyNotice: string
}
/* ------------------------------------------------------------------ */
/* Czat (ADR-0048)                                                      */
/* ------------------------------------------------------------------ */

export type ChatRoomType = 'pilgrimage' | 'group' | 'direct'
export type ChatMessageType = 'text' | 'image' | 'video' | 'audio' | 'file' | 'poll' | 'system'
export type ChatPinKind = 'pin' | 'announcement' | 'reminder'
export type ChatPinExpiryPreset = '24h' | '7d' | '30d' | 'never'
export type ChatSystemKind = 'history_shared' | 'room_info' | 'pin_added' | 'attendance'

export interface ChatSystemSnippet {
  id: string
  authorName: string
  preview: string
  created?: string
}

export interface ChatSystemMeta {
  sharedBy?: string
  recipientName?: string
  count?: number
  snippets?: ChatSystemSnippet[]
  checkId?: string
  deadline?: string
  [k: string]: unknown
}

export type ChatAttendanceStatus = 'pending' | 'present' | 'absent'
export type ChatAttendanceCheckStatus = 'open' | 'closed'

export interface ChatAttendanceEntry {
  id: string
  check: string
  user: string
  userName: string
  status: ChatAttendanceStatus
  confirmedAt?: string
  method?: 'qr' | 'manual'
}

export interface ChatAttendanceCheck {
  id: string
  room: string
  pilgrimage: string
  createdBy: string
  title: string
  deadline: string
  status: ChatAttendanceCheckStatus
  message?: string
  /** Token kodu QR — tylko dla sztabu; służy do wydrukowania jednego kodu na sprawdzenie. */
  qrToken?: string
  entries: ChatAttendanceEntry[]
}

export interface ChatRoom {
  id: string
  pilgrimage: string
  group?: string
  roomType: ChatRoomType
  dmParticipants: string[]
  dmPairKey?: string
  dmLabels?: Record<string, string>
  name: string
  description?: string
  lastMessageAt?: string
  created?: string
  updated?: string
}

export interface ChatMessage {
  id: string
  room: string
  author: string
  authorName: string
  body: string
  /** E2E (ADR-0060): szyfrogram AES-GCM (base64). Brak = wiadomość jawna/systemowa. */
  ciphertext?: string
  iv?: string
  /** Wersja klucza pokoju; 0 = „sprzed szyfrowania". */
  keyVersion?: number
  type: ChatMessageType
  attachments: string[]
  /** ADR-0062: pliki z odszyfrowanej koperty (klucze tylko w pamięci, nigdy w cache). */
  encryptedFiles?: EncryptedFileMeta[]
  linkUrls: string[]
  poll?: string
  roomType?: ChatRoomType
  dmParticipants: string[]
  replyTo?: string
  replyPreview?: string
  replyAuthorName?: string
  mentions: string[]
  systemKind?: ChatSystemKind
  systemMeta?: ChatSystemMeta
  /** ADR-0063: nagrobek — wiadomość usunięta (treść i szyfrogram niedostępne). */
  deletedAt?: string
  deletedBy?: string
  pilgrimage: string
  group?: string
  created?: string
  updated?: string
}

/** Klucz publiczny użytkownika czatu (ADR-0060). */
export interface ChatUserKey {
  id: string
  user: string
  publicKey: string
}

/** Klucz pokoju opakowany dla jednego członka (ADR-0060). */
export interface ChatRoomKey {
  id: string
  room: string
  user: string
  keyVersion: number
  wrappedKey: string
  createdBy: string
  epochRoot: boolean
}

/** ADR-0063: grupa wzmianek `@tag` — lista członków pokoju, którą sztab zapisuje w pokoju. */
export interface ChatMentionGroup {
  id: string
  room: string
  tag: string
  members: string[]
  createdBy?: string
}

export interface ChatPin {
  id: string
  room: string
  message?: string
  pilgrimage: string
  group?: string
  roomType?: ChatRoomType
  dmParticipants: string[]
  kind: ChatPinKind
  title?: string
  body: string
  mapPoint?: string
  author: string
  authorName: string
  expiresAt?: string
  eventAt?: string
  created?: string
  updated?: string
}

export const CHAT_ROOM_COLORS = ['teal', 'green', 'amber', 'blue', 'purple', 'rose', 'slate'] as const
export type ChatRoomColor = (typeof CHAT_ROOM_COLORS)[number]

export interface ChatRoomPref {
  id: string
  room: string
  user: string
  muted: boolean
  folder?: string
  color?: ChatRoomColor | ''
  lastSharedAt?: string
  created?: string
  updated?: string
}

export interface ChatDirectoryEntry {
  userId: string
  displayName: string
  roleLabel: string
  groupId?: string
  groupName?: string
  isStaff: boolean
  contactPhone?: string
}

export interface ChatDirectoryResponse {
  items: ChatDirectoryEntry[]
  pilgrimagePhone?: string
  groupPhones: Record<string, string>
}

export interface ChatReaction {
  id: string
  message: string
  user: string
  emoji: string
  created?: string
}

export interface ChatPollOption {
  id: string
  label: string
}

export interface ChatPoll {
  id: string
  room: string
  author: string
  question: string
  options: ChatPollOption[]
  multi: boolean
  closesAt?: string
  created?: string
}

export interface ChatPollVote {
  id: string
  poll: string
  user: string
  optionId: string
  created?: string
}
