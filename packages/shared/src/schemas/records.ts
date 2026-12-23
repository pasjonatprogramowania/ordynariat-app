/**
 * Schematy SUROWYCH rekordów PocketBase (nazwy pól snake_case).
 *
 * KONTRAKT (ADR-0014 § 4.2): schemat rekordu opisuje to, co przychodzi z API
 * (`first_name`, `is_published`, `starts_at`), a NIE model domenowy.
 * Model domenowy (camelCase) powstaje dopiero w maperze `packages/shared/src/mappers`.
 *
 * Opcjonalne pola tekstowe w PocketBase wracają jako pusty string `""`,
 * a relacje i daty jako `null` - dlatego schematy dopuszczają oba warianty,
 * a maper zamienia puste wartości na `undefined`.
 */
import { z } from 'zod'
import { LICENSE_STATUSES } from '../provenance.js'

const id = z.string().min(1)
/** Wymagany tekst - pusty string nie jest dopuszczany. */
const text = (max = 5000) => z.string().min(1).max(max)
/** Opcjonalny tekst: brak wartości to `null` albo `""` (tak zwraca PocketBase). */
const optionalText = (max = 5000) => z.union([z.string().max(max), z.null()]).optional()
const optionalNumber = z.union([z.number(), z.null()]).optional()
const optionalBool = z.union([z.boolean(), z.null()]).optional()
const optionalRelation = z.union([z.string(), z.null()]).optional()
const stringList = z.array(z.string())
const licenseStatus = z.union([z.enum(LICENSE_STATUSES), z.literal('')]).optional()

/** Pola proweniencji wspólne dla `songs` i `prayers` (ADR-0018). */
const provenanceFields = {
  author_text: optionalText(200),
  author_music: optionalText(200),
  translator: optionalText(200),
  arrangement: optionalText(200),
  death_dates: optionalText(300),
  source_name: optionalText(300),
  source_url: optionalText(512),
  source_page: optionalText(120),
  source_accessed_at: optionalText(64),
  second_source_name: optionalText(300),
  second_source_url: optionalText(512),
  license_status: licenseStatus,
  license_code: optionalText(120),
  license_url: optionalText(512),
  attribution: optionalText(1000),
  verified_at: optionalText(64),
  verified_by: optionalText(160),
  verification_note: optionalText(4000),
}

export const shirtSizeSchema = z
  .union([z.enum(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']), z.literal('')])
  .optional()

export const songLineRecordSchema = z.object({
  text: z.string(),
  chords: z.string(),
})

export const userRecordSchema = z.object({
  id,
  email: text(320),
  name: optionalText(120),
  phone: optionalText(40),
  role: z.enum(['user', 'admin', 'opiekun']),
  active_pilgrimage: optionalRelation,
  assigned_pilgrimage: optionalRelation,
  guardian_group: optionalRelation,
  is_superadmin: optionalBool,
  consent_marketing: optionalBool,
  last_login_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const pilgrimageRecordSchema = z.object({
  id,
  name: text(200),
  slug: text(120),
  edition: z.number(),
  start_date: text(64),
  end_date: text(64),
  description: optionalText(20000),
  hero_image: optionalText(512),
  status: z.enum(['draft', 'published', 'archived']),
  enrollment_open: z.boolean(),
  enrollment_opens_at: optionalText(64),
  enrollment_closes_at: optionalText(64),
  capacity: optionalNumber,
  contact_name: optionalText(120),
  contact_phone: optionalText(40),
  contact_email: optionalText(320),
  privacy_policy_url: optionalText(512),
  collect_pesel: z.boolean(),
  /** ADR-0117: brak pola w starym cache/API = czat włączony. */
  chat_disabled: optionalBool,
  retention_months: z.number(),
  ical_token: optionalText(128),
  updated: optionalText(64),
})

/** Publiczna lista do zapisu gościa - bez danych kontaktowych i tokenu ICS. */
export const publicPilgrimageRecordSchema = z.object({
  id,
  name: text(200),
  slug: text(120),
  start_date: text(64),
  end_date: text(64),
  enrollment_open: z.boolean(),
  enrollment_opens_at: optionalText(64),
  enrollment_closes_at: optionalText(64),
  privacy_policy_url: optionalText(512),
})

export const groupRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  name: text(120),
  leader_name: optionalText(120),
  leader_phone: optionalText(40),
  /** Opiekun jako relacja do `participants` (ADR-0041); stare kolumny tekstowe zostają. */
  leader_participant: optionalRelation,
  color: optionalText(32),
  capacity: optionalNumber,
  sort_order: optionalNumber,
  /** ADR-0093: nieznane wartości pomija mapper, więc tu zwykła lista tekstów. */
  disabled_features: stringList.nullable().optional(),
  updated: optionalText(64),
})

export const participantRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  user: optionalRelation,
  group: optionalRelation,
  first_name: text(80),
  last_name: text(80),
  email: text(320),
  phone: text(40),
  birth_date: optionalText(64),
  pesel: optionalText(11),
  address: optionalText(200),
  military_unit: optionalText(120),
  rank: optionalText(80),
  position: optionalText(120),
  shirt_size: shirtSizeSchema,
  health_notes: optionalText(1000),
  emergency_contact_name: optionalText(120),
  emergency_contact_phone: optionalText(40),
  status: z.enum(['pending', 'confirmed', 'waitlist', 'cancelled']),
  notes: optionalText(1000),
  consent_processing: optionalBool,
  consent_health: optionalBool,
  consent_image: optionalBool,
  consent_version: optionalText(32),
  consent_at: optionalText(64),
  consent_source: z.union([z.enum(['web', 'paper']), z.literal(''), z.null()]).optional(),
  consent_custom_type: optionalText(120),
  deletion_requested_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const songRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  slug: text(160),
  title: text(200),
  author: optionalText(120),
  category: optionalText(80),
  tags: stringList.nullable().optional(),
  youtube_url: optionalText(512),
  lines: z.array(songLineRecordSchema),
  sort_order: optionalNumber,
  is_published: optionalBool,
  ...provenanceFields,
  updated: optionalText(64),
})

export const prayerRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  slug: text(160),
  title: text(200),
  category: optionalText(80),
  subtitle: optionalText(200),
  body: text(50000),
  sort_order: optionalNumber,
  is_published: optionalBool,
  ...provenanceFields,
  updated: optionalText(64),
})

export const planDayRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  date: text(64),
  day_number: z.number(),
  title: optionalText(200),
  route: optionalText(500),
  is_published: optionalBool,
  groups: z.array(z.string()).optional().nullable(),
  updated: optionalText(64),
})

export const eventRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  day: text(32),
  slug: text(160),
  title: text(200),
  // Nieznany typ nie odrzuca rekordu - UI pokazuje wtedy „inne” (F-12).
  type: z.string(),
  starts_at: text(64),
  ends_at: optionalText(64),
  place_name: optionalText(200),
  address: optionalText(300),
  lat: optionalNumber,
  lng: optionalNumber,
  description: optionalText(20000),
  image: optionalText(512),
  tips: stringList.nullable().optional(),
  groups: stringList.nullable().optional(),
  contact_name: optionalText(120),
  contact_role: optionalText(120),
  contact_phone: optionalText(40),
  sort_order: optionalNumber,
  updated: optionalText(64),
})

export const mapPointRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  name: text(200),
  description: optionalText(2000),
  lat: z.number(),
  lng: z.number(),
  category: optionalText(80),
  icon: optionalText(64),
  is_published: optionalBool,
  updated: optionalText(64),
})

/** Kolekcja `map_routes` - trasa łączy dwa punkty `map_points` (ADR-0037). */
export const mapRouteRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  name: text(160),
  description: optionalText(1000),
  from: text(32),
  to: text(32),
  is_published: optionalBool,
  sort_order: optionalNumber,
  created: optionalText(64),
  updated: optionalText(64),
})

export const userPointRecordSchema = z.object({
  id,
  user: text(32),
  pilgrimage: text(32),
  name: text(200),
  lat: z.number(),
  lng: z.number(),
  note: optionalText(1000),
})

export const favoriteRecordSchema = z.object({
  id,
  user: text(32),
  pilgrimage: text(32),
  item_type: z.enum(['song', 'prayer']),
  item_id: text(64),
})

export const pushSubscriptionRecordSchema = z.object({
  id,
  user: text(32),
  pilgrimage: optionalRelation,
  endpoint: text(1024),
  p256dh: text(255),
  auth: text(255),
  user_agent: optionalText(300),
  consent_version: optionalText(32),
  consent_at: optionalText(64),
})

export const accessLogRecordSchema = z.object({
  id,
  user: optionalRelation,
  pilgrimage: optionalRelation,
  action: z.enum([
    'list_participants',
    'view_participant',
    'update_participant',
    'export_participants',
    'export_own_data',
    'delete_data',
    'delete_user',
    'create_participant',
    'create_user',
    'create_pilgrimage',
    'update_pilgrimage',
    'archive_pilgrimage',
    'remove_pilgrimage',
    'create_group',
    'update_group',
    'remove_group',
    'assign_group',
    'create_song',
    'update_song',
    'remove_song',
    'create_prayer',
    'update_prayer',
    'remove_prayer',
    'create_day',
    'update_day',
    'remove_day',
    'create_event',
    'update_event',
    'remove_event',
    'publish_plan',
    'create_map_point',
    'update_map_point',
    'remove_map_point',
    'grant_role',
    'revoke_role',
    'change_email',
    'request_deletion',
    'staff_login_code',
    'access_log.view',
  ]),
  record_count: optionalNumber,
  details: optionalText(300),
  created: optionalText(64),
  expand: z
    .object({
      user: z.object({ email: z.string() }).optional(),
      pilgrimage: z.object({ name: z.string() }).optional(),
    })
    .optional(),
})

export const emailMessageRecordSchema = z.object({
  id,
  to: text(320),
  template: z.enum(['otp', 'enrollment_confirmation', 'reminder']),
  status: z.enum(['queued', 'sent', 'failed']),
  error: optionalText(1000),
  attempts: z.number(),
  pilgrimage: optionalRelation,
  created: optionalText(64),
})

/** Pola słownikowe opinii: w bazie pusty string oznacza brak wyboru. */
const feedbackSource = z.enum(['song_report', 'anonymous_survey'])
const feedbackCategory = z.enum([
  'pilgrimage_opinion',
  'app_bug',
  'content_error',
  'map_issue',
  'schedule_issue',
  'login_issue',
  'accessibility',
  'suggestion',
  'complaint',
  'song_report',
  'other',
])
const university = z
  .union([z.enum(['wat', 'law', 'awl', 'amw', 'umed', 'other', 'not_specified']), z.literal(''), z.null()])
  .optional()
const gender = z
  .union([z.enum(['female', 'male', 'other', 'not_specified']), z.literal(''), z.null()])
  .optional()
const ageRange = z
  .union([
    z.enum(['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus', 'not_specified']),
    z.literal(''),
    z.null(),
  ])
  .optional()

/** Kolekcja `feedback` - bez relacji do użytkownika (anonimowość). */
export const feedbackRecordSchema = z.object({
  id,
  source: feedbackSource,
  category: feedbackCategory,
  message: text(10000),
  song_slug: optionalText(160),
  song_title: optionalText(200),
  university,
  university_other: optionalText(200),
  gender,
  age: ageRange,
  created: optionalText(64),
  updated: optionalText(64),
})

/** Kolekcja `feedback_settings` - jeden rekord tworzy administrator. */
export const feedbackSettingsRecordSchema = z.object({
  id,
  anonymous_enabled: optionalBool,
  created: optionalText(64),
  updated: optionalText(64),
})

/** Kolekcja `people` - dane osobowe, wyłącznie dla roli admin. */
export const personRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  name: text(160),
  role: optionalText(120),
  phone: optionalText(40),
  email: optionalText(320),
  notes: optionalText(1000),
  sort_order: optionalNumber,
  created: optionalText(64),
  updated: optionalText(64),
})

/** Kolekcja `news` - treść publiczna po publikacji pielgrzymki i wpisu.
 * `image`/`file` to nazwy plików w storage PocketBase (ADR-0038). */
export const newsRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  title: text(200),
  body: text(20000),
  excerpt: optionalText(500),
  image: optionalText(512),
  image_url: optionalText(512),
  file: optionalText(512),
  file_url: optionalText(512),
  link_url: optionalText(512),
  link_title: optionalText(200),
  is_published: optionalBool,
  published_at: optionalText(64),
  author_name: optionalText(120),
  author_role: optionalText(120),
  author_phone: optionalText(40),
  sort_order: optionalNumber,
  groups: z.array(z.string()).optional().nullable(),
  created: optionalText(64),
  updated: optionalText(64),
})

export type UserRecord = z.infer<typeof userRecordSchema>
export type PilgrimageRecord = z.infer<typeof pilgrimageRecordSchema>
export type GroupRecord = z.infer<typeof groupRecordSchema>
export type ParticipantRecord = z.infer<typeof participantRecordSchema>
export type SongRecord = z.infer<typeof songRecordSchema>
export type PrayerRecord = z.infer<typeof prayerRecordSchema>
export type PlanDayRecord = z.infer<typeof planDayRecordSchema>
export type EventRecord = z.infer<typeof eventRecordSchema>
export type MapPointRecord = z.infer<typeof mapPointRecordSchema>
export type MapRouteRecord = z.infer<typeof mapRouteRecordSchema>
export type UserPointRecord = z.infer<typeof userPointRecordSchema>
export type FavoriteRecord = z.infer<typeof favoriteRecordSchema>
export type PushSubscriptionRecord = z.infer<typeof pushSubscriptionRecordSchema>
export type AccessLogRecord = z.infer<typeof accessLogRecordSchema>
export type EmailMessageRecord = z.infer<typeof emailMessageRecordSchema>
export type FeedbackRecord = z.infer<typeof feedbackRecordSchema>
export type FeedbackSettingsRecord = z.infer<typeof feedbackSettingsRecordSchema>
/** Kolekcja `pilgrimage_documents` - dokumenty widoczne dla przypisanego konta.
 * `file` to nazwa pliku w storage PocketBase (ADR-0038). */
export const pilgrimageDocumentRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  name: text(200),
  description: optionalText(1000),
  file: optionalText(512),
  file_url: optionalText(1000),
  sort_order: optionalNumber,
  is_published: optionalBool,
  created: optionalText(64),
  updated: optionalText(64),
})

/** Kategoria nagrań (ADR-0069). Pusta `pilgrimage` = kategoria wspólna. */
export const recordingCategoryRecordSchema = z.object({
  id,
  pilgrimage: optionalText(32),
  name: text(200),
  description: optionalText(1000),
  groups: z.array(z.string()).optional().nullable(),
  sort_order: optionalNumber,
  created: optionalText(64),
  updated: optionalText(64),
})

/** Status konwersji nagrania w `media-worker` (ADR-0069). */
export const recordingStatusValues = ['pending', 'processing', 'ready', 'failed'] as const

/** Kolekcja `recordings` - `audio` to nazwa pliku m4a w storage PocketBase. */
export const recordingRecordSchema = z.object({
  id,
  category: text(32),
  title: text(200),
  description: optionalText(1000),
  sort_order: optionalNumber,
  audio: optionalText(512),
  duration_s: optionalNumber,
  size_bytes: optionalNumber,
  status: z.enum(recordingStatusValues),
  error: optionalText(1000),
  created: optionalText(64),
  updated: optionalText(64),
})

export type PersonRecord = z.infer<typeof personRecordSchema>
export type NewsRecord = z.infer<typeof newsRecordSchema>
export type PilgrimageDocumentRecord = z.infer<typeof pilgrimageDocumentRecordSchema>
export type RecordingCategoryRecord = z.infer<typeof recordingCategoryRecordSchema>
export type RecordingRecord = z.infer<typeof recordingRecordSchema>

/** Kolekcja `drive_links` - linki do zasobów zewnętrznych per grupa (ADR-0068).
 * `groups` puste = link dla całej pielgrzymki; widoczność wymusza API. */
export const driveLinkRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  description: text(300),
  url: text(2000),
  groups: z.array(z.string()).optional().nullable(),
  sort_order: optionalNumber,
  created: optionalText(64),
  updated: optionalText(64),
})

export type DriveLinkRecord = z.infer<typeof driveLinkRecordSchema>

/* ------------------------------------------------------------------ */
/* Czat (ADR-0048)                                                      */
/* ------------------------------------------------------------------ */

const chatRoomType = z.enum(['pilgrimage', 'group', 'direct'])
const chatMessageType = z.enum(['text', 'image', 'video', 'audio', 'file', 'poll', 'system'])
const chatPinKind = z.enum(['pin', 'announcement', 'reminder'])
const chatSystemKind = z.enum(['history_shared', 'room_info', 'pin_added', 'attendance'])
const jsonStringArray = z.union([z.array(z.string()), z.string(), z.null()]).optional()
const jsonRecordField = z.union([z.record(z.string(), z.unknown()), z.string(), z.null()]).optional()

export const chatRoomRecordSchema = z.object({
  id,
  pilgrimage: text(32),
  group: optionalRelation,
  /** ADR-0104: grupy pokoju (multi); puste = cała pielgrzymka. */
  groups: jsonStringArray,
  room_type: z.union([chatRoomType, z.literal(''), z.null()]).optional(),
  dm_participants: jsonStringArray,
  dm_pair_key: optionalText(160),
  dm_labels: jsonRecordField,
  name: text(200),
  description: optionalText(500),
  last_message_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatMessageRecordSchema = z.object({
  id,
  room: text(32),
  author: text(32),
  author_name: text(120),
  body: optionalText(4000),
  ciphertext: optionalText(24000),
  iv: optionalText(64),
  key_version: optionalNumber,
  type: chatMessageType,
  attachments: z.array(z.string()).optional().nullable(),
  link_urls: z.array(z.string()).optional().nullable(),
  poll: optionalRelation,
  pilgrimage: text(32),
  group: optionalRelation,
  room_type: z.union([chatRoomType, z.literal(''), z.null()]).optional(),
  dm_participants: jsonStringArray,
  reply_to: optionalRelation,
  reply_preview: optionalText(180),
  reply_author_name: optionalText(120),
  mentions: jsonStringArray,
  system_kind: z.union([chatSystemKind, z.literal(''), z.null()]).optional(),
  system_meta: jsonRecordField,
  deleted_at: optionalText(64),
  deleted_by: optionalRelation,
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatUserKeyRecordSchema = z.object({
  id,
  user: text(32),
  public_key: text(200),
})

export const chatRoomKeyRecordSchema = z.object({
  id,
  room: text(32),
  user: text(32),
  key_version: z.number().int().min(1),
  wrapped_key: text(1000),
  created_by: text(32),
  epoch_root: z.boolean().optional().nullable(),
})

export const chatMentionGroupRecordSchema = z.object({
  id,
  room: text(32),
  tag: text(24),
  members: jsonStringArray,
  created_by: optionalRelation,
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatPinRecordSchema = z.object({
  id,
  room: text(32),
  message: optionalRelation,
  pilgrimage: text(32),
  group: optionalRelation,
  room_type: z.union([chatRoomType, z.literal(''), z.null()]).optional(),
  dm_participants: jsonStringArray,
  kind: chatPinKind,
  title: optionalText(160),
  body: text(1200),
  map_point: optionalRelation,
  author: text(32),
  author_name: text(120),
  expires_at: optionalText(64),
  event_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatRoomPrefRecordSchema = z.object({
  id,
  room: text(32),
  user: text(32),
  muted: optionalBool,
  folder: optionalText(60),
  color: optionalText(24),
  last_shared_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatDirectoryEntrySchema = z.object({
  userId: text(32),
  displayName: text(120),
  roleLabel: text(80),
  groupId: optionalText(32),
  groupName: optionalText(120),
  isStaff: z.boolean().optional().default(false),
  contactPhone: optionalText(40),
})

export const chatDirectoryResponseSchema = z.object({
  items: z.array(chatDirectoryEntrySchema),
  pilgrimagePhone: optionalText(40),
  groupPhones: z.record(z.string(), z.string()).optional().default({}),
})

export const chatReactionRecordSchema = z.object({
  id,
  message: text(32),
  user: text(32),
  emoji: text(32),
  created: optionalText(64),
})

export const chatPollOptionRecordSchema = z.object({
  id: z.string(),
  label: z.string(),
})

export const chatPollRecordSchema = z.object({
  id,
  room: text(32),
  author: text(32),
  question: text(300),
  options: z.array(chatPollOptionRecordSchema),
  multi: optionalBool,
  closes_at: optionalText(64),
  created: optionalText(64),
  updated: optionalText(64),
})

export const chatPollVoteRecordSchema = z.object({
  id,
  poll: text(32),
  user: text(32),
  option_id: text(64),
  created: optionalText(64),
})

export type ChatRoomRecord = z.infer<typeof chatRoomRecordSchema>
export type ChatMessageRecord = z.infer<typeof chatMessageRecordSchema>
export type ChatPinRecord = z.infer<typeof chatPinRecordSchema>
export type ChatRoomPrefRecord = z.infer<typeof chatRoomPrefRecordSchema>
export type ChatReactionRecord = z.infer<typeof chatReactionRecordSchema>
export type ChatPollRecord = z.infer<typeof chatPollRecordSchema>
export type ChatPollVoteRecord = z.infer<typeof chatPollVoteRecordSchema>
