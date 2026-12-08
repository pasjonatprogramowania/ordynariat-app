/**
 * Stałe wspólne dla obu aplikacji.
 * Nazwy kolekcji muszą być zgodne z migracjami w `apps/api/migrations/`
 * i z `docs/architecture/model-danych.md`.
 */

/** Nazwy kolekcji PocketBase - jedno miejsce w całym repo. */
export const COLLECTIONS = {
  users: 'users',
  pilgrimages: 'pilgrimages',
  groups: 'groups',
  participants: 'participants',
  songs: 'songs',
  prayers: 'prayers',
  planDays: 'plan_days',
  events: 'events',
  mapPoints: 'map_points',
  mapRoutes: 'map_routes',
  news: 'news',
  people: 'people',
  pilgrimageDocuments: 'pilgrimage_documents',
  recordingCategories: 'recording_categories',
  recordings: 'recordings',
  recordingSources: 'recording_sources',
  driveLinks: 'drive_links',
  userPoints: 'user_points',
  favorites: 'favorites',
  pushSubscriptions: 'push_subscriptions',
  accessLogs: 'access_logs',
  emailMessages: 'email_messages',
  retentionReports: 'retention_reports',
  securityEvents: 'security_events',
  dataRequests: 'data_requests',
  deletionTokens: 'deletion_tokens',
  chatRooms: 'chat_rooms',
  chatMessages: 'chat_messages',
  chatReactions: 'chat_reactions',
  chatPolls: 'chat_polls',
  chatPollVotes: 'chat_poll_votes',
  chatPushOutbox: 'chat_push_outbox',
  chatPins: 'chat_pins',
  chatMentionGroups: 'chat_mention_groups',
  chatUserKeys: 'chat_user_keys',
  chatKeyBackups: 'chat_key_backups',
  chatRoomKeys: 'chat_room_keys',
  chatRoomPrefs: 'chat_room_prefs',
  chatAttendanceChecks: 'chat_attendance_checks',
  chatAttendanceEntries: 'chat_attendance_entries',
} as const

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS]

/** Kolory znaczników i tras mapy (Leaflet nie czyta zmiennych CSS w atrybutach SVG). */
export const MAP_COLORS = {
  ink: '#35444C',
  accent: '#516169',
  warning: '#8A6D1F',
  halo: '#FFFFFF',
} as const

/**
 * Paleta kolorów grup (E3-07) - wspólna dla panelu i aplikacji pielgrzyma.
 * Kolory mają kontrast >= 4,5:1 na białym tle i są rozróżnialne bez koloru
 * (nazwa grupy zawsze obok swatcha).
 */
export const GROUP_COLORS = [
  '#35444C',
  '#8B0000',
  '#1B5E20',
  '#0D47A1',
  '#4A148C',
  '#8D6E00',
  '#00695C',
  '#4E342E',
] as const

export type GroupColor = (typeof GROUP_COLORS)[number]

/** Czas ważności kodu OTP w minutach (ADR-0003). */
export const OTP_TTL_MINUTES = 15
/** Twardy cooldown między żądaniami kodu w sekundach (ADR-0011 § 4). */
export const OTP_RESEND_SECONDS = 60
/** Limit kodów na godzinę dla jednego adresu (ADR-0056; przy cooldownie 60 s nieosiągalny). */
export const OTP_MAX_PER_HOUR = 60
/** Żadna blokada logowania nie trwa dłużej niż tyle sekund (ADR-0056). */
export const OTP_MAX_WAIT_SECONDS = 60
/** Okno limitera IP dla OTP w sekundach (ADR-0056). */
export const OTP_IP_WINDOW_SECONDS = 60
/** Żądania `request-otp` z jednego IP w oknie (ADR-0056). */
export const OTP_IP_REQUESTS_PER_WINDOW = 100
/** Żądania `auth-with-otp` z jednego IP w oknie (ADR-0056). */
export const OTP_IP_VERIFY_PER_WINDOW = 200
/** Limit prób wpisania kodu (ADR-0011 § 4). */
export const OTP_MAX_ATTEMPTS = 5

/** Twardy limit czasu żądania HTTP w milisekundach (AGENTS.md § 8.4). */
export const API_TIMEOUT_MS = 3000

/** Wersja schematu cache - podniesienie kasuje cache bez migracji (F-06). */
export const CACHE_SCHEMA_VERSION = 4

/**
 * Aplikacja w ramach jednego originu. W APK pielgrzym i panel organizatora
 * dzielą `http://localhost`, więc sesja i cache muszą mieć osobne klucze
 * (A-05). `web` jest domyślne dla kodu współdzielonego.
 */
export type AppNamespace = 'web' | 'admin'

/** Prefiks kluczy aplikacji: `ordynariat:web`, `ordynariat:admin`. */
export const appStoragePrefix = (namespace: AppNamespace = 'web'): string => `ordynariat:${namespace}`

/** Prefiks cache aplikacji - wersja schematu jest doklejana w kluczu wpisu. */
export const cacheKeyPrefix = (namespace: AppNamespace = 'web'): string =>
  `${appStoragePrefix(namespace)}:cache`

/**
 * Dawny, wspólny prefiks cache (przed A-05). Zostaje do jednorazowego
 * sprzątania starych wpisów; nowy kod używa `cacheKeyPrefix(namespace)`.
 */
export const CACHE_KEY_PREFIX = 'ordynariat:cache'

/** Czas życia wpisu cache dla treści pielgrzymki (7 dni, ADR-0014 § 5.3). */
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Domyślny czas trwania wydarzenia w minutach, gdy brak `ends_at` (E5, C-01).
 * Musi być równe `FALLBACK_DURATION_MINUTES` w `apps/api/hooks/lib/ical.js`
 * (test spójności pilnuje).
 */
export const EVENT_FALLBACK_DURATION_MINUTES = 60

/**
 * Domyślna liczba rekordów na stronę per kolekcja.
 * Paginacja jest ustawiana per kolekcja, nie globalnie.
 */
export const DEFAULT_PER_PAGE: Record<string, number> = {
  users: 100,
  pilgrimages: 50,
  groups: 100,
  participants: 50,
  songs: 200,
  prayers: 200,
  plan_days: 100,
  events: 300,
  map_points: 200,
  map_routes: 200,
  news: 100,
  people: 100,
  pilgrimage_documents: 100,
  recording_categories: 100,
  recordings: 200,
  recording_sources: 50,
  user_points: 200,
  favorites: 200,
  push_subscriptions: 100,
  access_logs: 100,
  email_messages: 100,
  retention_reports: 50,
  security_events: 100,
  data_requests: 100,
  deletion_tokens: 20,
}

/** Limit czasu na przesyłanie plików (wideo, audio, PDF, załączniki czatu). */
export const API_UPLOAD_TIMEOUT_MS = 60_000

/** Limit wysyłki oryginału nagrania (do 200 MB) - dłuższy niż zwykły upload. */
export const API_RECORDING_UPLOAD_TIMEOUT_MS = 10 * 60_000

/** Maksymalna liczba załączników w jednej wiadomości czatu. */
export const CHAT_MAX_ATTACHMENTS = 10

/** Maksymalny rozmiar pojedynczego załącznika czatu (200 MB, dowolny format). */
export const CHAT_MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024
