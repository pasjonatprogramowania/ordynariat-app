/**
 * Jawne mapowanie rekordów PocketBase (snake_case) na model domenowy (camelCase).
 *
 * KONTRAKT (ADR-0014 § 4):
 * - surowy rekord z API to `unknown` - nigdy `as` i nigdy `any`,
 * - walidacja zod dotyczy SUROWEGO rekordu (pola snake_case),
 * - mapowanie jest pisane ręcznie, per kolekcja: każda linia jest pokryta testem,
 * - `toX(record)` NIE rzuca wyjątku - zwraca `Result<X>`,
 * - brak automatycznej konwersji nazw pól (literówka = błąd walidacji, nie `undefined`).
 *
 * Funkcje `toRawX` działają w drugą stronę: model domenowy -> rekord do zapisu.
 */
import { z } from 'zod'
import { fail, ok } from '../result.js'
import { maskEmail, normalizeTimestamp } from '../utils.js'
import { LICENSE_STATUSES } from '../provenance.js'
import { isAppFeatureId } from '../features.js'
import type { ContentProvenance, LicenseStatus } from '../provenance.js'
import { CHAT_ROOM_COLORS } from '../types.js'
import type { AppError, ChatRoomColor, Result } from '../types.js'
import type {
  AccessLog,
  ChatDirectoryResponse,
  ChatMessage,
  ChatMentionGroup,
  ChatPin,
  ChatRoomKey,
  ChatUserKey,
  ChatPinExpiryPreset,
  ChatPoll,
  ChatPollVote,
  ChatReaction,
  ChatRoom,
  ChatRoomPref,
  ChatRoomType,
  ChatSystemKind,
  ChatSystemMeta,
  EmailMessage,
  Favorite,
  Feedback,
  FeedbackInput,
  FeedbackSettings,
  Group,
  MapPoint,
  MapRoute,
  NewsItem,
  Participant,
  Person,
  ParticipantAdminEdit,
  ParticipantEdit,
  Pilgrimage,
  PilgrimageDocument,
  DriveLink,
  PilgrimageEvent,
  PlanDay,
  Recording,
  RecordingCategory,
  Prayer,
  PublicPilgrimage,
  PushSubscription,
  Song,
  SongLine,
  User,
  UserPoint,
} from '../types.js'
import {
  accessLogRecordSchema,
  chatDirectoryResponseSchema,
  chatMessageRecordSchema,
  chatMentionGroupRecordSchema,
  chatPinRecordSchema,
  chatRoomKeyRecordSchema,
  chatUserKeyRecordSchema,
  chatPollRecordSchema,
  chatPollVoteRecordSchema,
  chatReactionRecordSchema,
  chatRoomPrefRecordSchema,
  chatRoomRecordSchema,
  emailMessageRecordSchema,
  eventRecordSchema,
  favoriteRecordSchema,
  feedbackRecordSchema,
  feedbackSettingsRecordSchema,
  groupRecordSchema,
  mapPointRecordSchema,
  mapRouteRecordSchema,
  newsRecordSchema,
  participantRecordSchema,
  personRecordSchema,
  pilgrimageDocumentRecordSchema,
  driveLinkRecordSchema,
  pilgrimageRecordSchema,
  planDayRecordSchema,
  recordingCategoryRecordSchema,
  recordingRecordSchema,
  prayerRecordSchema,
  publicPilgrimageRecordSchema,
  pushSubscriptionRecordSchema,
  songRecordSchema,
  userPointRecordSchema,
  userRecordSchema,
} from '../schemas/records.js'

/** Surowy rekord z API - dopóki nie przejdzie walidacji, to `unknown`. */
export type RawRecord = Record<string, unknown>

/** Błąd walidacji rekordu - komunikat jest kluczem i18n, pole wskazuje problem. */
export const validationError = (error: z.ZodError): AppError => ({
  kind: 'validation',
  message: 'Dane z serwera są niepoprawne.',
  retryable: false,
  details: error.issues.map((issue) => ({
    path: issue.path.join('.') || '(rekord)',
    messageKey: 'validation.record',
  })),
})

/** Pusty tekst z bazy (`""`) i `null` to brak wartości. */
const text = (value: string | null | undefined): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const number = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** Data z PocketBase (`YYYY-MM-DD HH:mm:ss.sssZ`) -> `YYYY-MM-DD` dla formularzy. */
const date = (value: string | null | undefined): string | undefined => {
  const raw = text(value)
  return raw ? raw.slice(0, 10) : undefined
}

/** Znacznik czasu z PocketBase (`YYYY-MM-DD HH:mm:ss...`) znormalizowany do ISO (`T`) dla Safari/WebKit. */
const timestamp = (value: string | null | undefined): string | undefined => {
  const raw = text(value)
  return raw ? normalizeTimestamp(raw) : undefined
}

const bool = (value: boolean | null | undefined, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback

/** Usuwa pola o wartości `undefined` - nie wysyłamy ich do bazy. */
const compact = (record: RawRecord): RawRecord => {
  const out: RawRecord = {}
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

const EVENT_TYPES = ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other'] as const

const eventType = (value: string): (typeof EVENT_TYPES)[number] =>
  (EVENT_TYPES.find((type) => type === value) ?? 'other') as (typeof EVENT_TYPES)[number]

/* ------------------------------------------------------------------ */
/* users                                                               */
/* ------------------------------------------------------------------ */

export const toUser = (record: unknown): Result<User> => {
  const parsed = userRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    email: raw.email,
    name: text(raw.name),
    phone: text(raw.phone),
    role: raw.role,
    activePilgrimage: text(raw.active_pilgrimage),
    assignedPilgrimage: text(raw.assigned_pilgrimage),
    guardianGroup: text(raw.guardian_group),
    isSuperadmin: bool(raw.is_superadmin, false),
    consentMarketing: bool(raw.consent_marketing, false),
    lastLoginAt: text(raw.last_login_at),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawUser = (user: Partial<User>): RawRecord =>
  compact({
    name: user.name,
    phone: user.phone,
    role: user.role,
    active_pilgrimage: user.activePilgrimage,
    assigned_pilgrimage: user.assignedPilgrimage,
    guardian_group: user.guardianGroup,
    is_superadmin: user.isSuperadmin,
    consent_marketing: user.consentMarketing,
    last_login_at: user.lastLoginAt,
  })

/* ------------------------------------------------------------------ */
/* pilgrimages                                                         */
/* ------------------------------------------------------------------ */

export const toPilgrimage = (record: unknown): Result<Pilgrimage> => {
  const parsed = pilgrimageRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    edition: raw.edition,
    startDate: raw.start_date,
    endDate: raw.end_date,
    description: text(raw.description),
    heroImage: text(raw.hero_image),
    status: raw.status,
    enrollmentOpen: raw.enrollment_open,
    enrollmentOpensAt: text(raw.enrollment_opens_at),
    enrollmentClosesAt: text(raw.enrollment_closes_at),
    capacity: number(raw.capacity),
    contactName: text(raw.contact_name),
    contactPhone: text(raw.contact_phone),
    contactEmail: text(raw.contact_email),
    privacyPolicyUrl: text(raw.privacy_policy_url),
    collectPesel: raw.collect_pesel,
    chatDisabled: raw.chat_disabled ?? false,
    retentionMonths: raw.retention_months,
    icalToken: text(raw.ical_token),
    updatedAt: text(raw.updated),
  })
}

export const toPublicPilgrimage = (record: unknown): Result<PublicPilgrimage> => {
  const parsed = publicPilgrimageRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    startDate: raw.start_date,
    endDate: raw.end_date,
    enrollmentOpen: raw.enrollment_open,
    enrollmentOpensAt: text(raw.enrollment_opens_at),
    enrollmentClosesAt: text(raw.enrollment_closes_at),
    privacyPolicyUrl: text(raw.privacy_policy_url),
  })
}

export const toRawPilgrimage = (pilgrimage: Partial<Pilgrimage>): RawRecord =>
  compact({
    name: pilgrimage.name,
    slug: pilgrimage.slug,
    edition: pilgrimage.edition,
    start_date: pilgrimage.startDate,
    end_date: pilgrimage.endDate,
    description: pilgrimage.description,
    hero_image: pilgrimage.heroImage,
    status: pilgrimage.status,
    enrollment_open: pilgrimage.enrollmentOpen,
    enrollment_opens_at: pilgrimage.enrollmentOpensAt,
    enrollment_closes_at: pilgrimage.enrollmentClosesAt,
    capacity: pilgrimage.capacity,
    contact_name: pilgrimage.contactName,
    contact_phone: pilgrimage.contactPhone,
    contact_email: pilgrimage.contactEmail,
    privacy_policy_url: pilgrimage.privacyPolicyUrl,
    collect_pesel: pilgrimage.collectPesel,
    chat_disabled: pilgrimage.chatDisabled,
    retention_months: pilgrimage.retentionMonths,
    ical_token: pilgrimage.icalToken,
  })

/* ------------------------------------------------------------------ */
/* groups                                                              */
/* ------------------------------------------------------------------ */

export const toGroup = (record: unknown): Result<Group> => {
  const parsed = groupRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    leaderName: text(raw.leader_name),
    leaderPhone: text(raw.leader_phone),
    leaderParticipantId: text(raw.leader_participant),
    color: text(raw.color),
    capacity: number(raw.capacity),
    sortOrder: number(raw.sort_order),
    disabledFeatures: (raw.disabled_features ?? []).filter(isAppFeatureId),
    updatedAt: text(raw.updated),
  })
}

export const toRawGroup = (group: Partial<Group>): RawRecord =>
  compact({
    pilgrimage: group.pilgrimage,
    name: group.name,
    leader_name: group.leaderName,
    leader_phone: group.leaderPhone,
    leader_participant: group.leaderParticipantId,
    color: group.color,
    capacity: group.capacity,
    sort_order: group.sortOrder,
    disabled_features: group.disabledFeatures,
  })

/* ------------------------------------------------------------------ */
/* participants - DANE OSOBOWE                                         */
/* ------------------------------------------------------------------ */

export const toParticipant = (record: unknown): Result<Participant> => {
  const parsed = participantRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    user: text(raw.user),
    group: text(raw.group),
    firstName: raw.first_name,
    lastName: raw.last_name,
    email: raw.email,
    phone: raw.phone,
    birthDate: text(raw.birth_date),
    pesel: text(raw.pesel),
    address: text(raw.address),
    militaryUnit: text(raw.military_unit),
    rank: text(raw.rank),
    position: text(raw.position),
    shirtSize: raw.shirt_size === '' ? undefined : raw.shirt_size,
    healthNotes: text(raw.health_notes),
    emergencyContactName: text(raw.emergency_contact_name),
    emergencyContactPhone: text(raw.emergency_contact_phone),
    status: raw.status,
    notes: text(raw.notes),
    consentProcessing: bool(raw.consent_processing, false),
    consentHealth: bool(raw.consent_health, false),
    consentImage: bool(raw.consent_image, false),
    consentVersion: text(raw.consent_version),
    consentAt: text(raw.consent_at),
    consentSource: raw.consent_source === '' ? undefined : (raw.consent_source ?? undefined),
    consentCustomType: text(raw.consent_custom_type),
    deletionRequestedAt: text(raw.deletion_requested_at),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

/** Formularz zapisu (camelCase) -> rekord `participants` (snake_case). */
export const toRawParticipant = (participant: {
  pilgrimageId?: string
  userId?: string
  groupId?: string
  firstName?: string
  lastName?: string
  email?: string
  phone?: string
  birthDate?: string
  pesel?: string
  address?: string
  militaryUnit?: string
  rank?: string
  position?: string
  shirtSize?: string
  healthNotes?: string
  emergencyContactName?: string
  emergencyContactPhone?: string
  consentProcessing?: boolean
  consentHealth?: boolean
  consentImage?: boolean
  consentVersion?: string
}): RawRecord =>
  compact({
    pilgrimage: participant.pilgrimageId,
    user: participant.userId,
    group: participant.groupId,
    first_name: participant.firstName,
    last_name: participant.lastName,
    email: participant.email,
    phone: participant.phone,
    birth_date: participant.birthDate,
    pesel: participant.pesel,
    address: participant.address,
    military_unit: participant.militaryUnit,
    rank: participant.rank,
    position: participant.position,
    shirt_size: participant.shirtSize,
    health_notes: participant.healthNotes,
    emergency_contact_name: participant.emergencyContactName,
    emergency_contact_phone: participant.emergencyContactPhone,
    consent_processing: participant.consentProcessing,
    consent_health: participant.consentHealth,
    consent_image: participant.consentImage,
    consent_version: participant.consentVersion,
  })

/** Zmiana własnych danych przez uczestnika (F-11). */
export const toRawParticipantEdit = (patch: ParticipantEdit): RawRecord =>
  compact({
    phone: patch.phone,
    shirt_size: patch.shirtSize,
    health_notes: patch.healthNotes,
    emergency_contact_name: patch.emergencyContactName,
    emergency_contact_phone: patch.emergencyContactPhone,
  })

/**
 * Zmiana rekordu przez organizatora (E3-05, E3-14). `undefined` = pole bez zmian,
 * `null` = wyczyszczenie pola (PocketBase przyjmuje pusty string w polach
 * opcjonalnych i relacji).
 */
export const toRawParticipantAdminEdit = (patch: ParticipantAdminEdit): RawRecord => {
  const raw: RawRecord = {}
  if (patch.status !== undefined) raw.status = patch.status
  if (patch.groupId !== undefined) raw.group = patch.groupId ?? ''
  if (patch.notes !== undefined) raw.notes = patch.notes ?? ''
  if (patch.userId !== undefined) raw.user = patch.userId ?? ''
  if (patch.firstName !== undefined) raw.first_name = patch.firstName
  if (patch.lastName !== undefined) raw.last_name = patch.lastName
  if (patch.email !== undefined) raw.email = patch.email
  if (patch.phone !== undefined) raw.phone = patch.phone
  if (patch.birthDate !== undefined) raw.birth_date = patch.birthDate ?? ''
  if (patch.militaryUnit !== undefined) raw.military_unit = patch.militaryUnit
  if (patch.rank !== undefined) raw.rank = patch.rank
  if (patch.position !== undefined) raw.position = patch.position
  if (patch.shirtSize !== undefined) raw.shirt_size = patch.shirtSize ?? ''
  if (patch.healthNotes !== undefined) raw.health_notes = patch.healthNotes ?? ''
  if (patch.emergencyContactName !== undefined) raw.emergency_contact_name = patch.emergencyContactName ?? ''
  if (patch.emergencyContactPhone !== undefined)
    raw.emergency_contact_phone = patch.emergencyContactPhone ?? ''
  if (patch.consentProcessing !== undefined) raw.consent_processing = patch.consentProcessing
  if (patch.consentHealth !== undefined) raw.consent_health = patch.consentHealth
  if (patch.consentImage !== undefined) raw.consent_image = patch.consentImage
  if (patch.consentVersion !== undefined) raw.consent_version = patch.consentVersion
  if (patch.consentSource !== undefined) raw.consent_source = patch.consentSource
  if (patch.consentCustomType !== undefined) raw.consent_custom_type = patch.consentCustomType
  if (patch.deletionRequestedAt !== undefined) raw.deletion_requested_at = patch.deletionRequestedAt ?? ''
  return raw
}

/* ------------------------------------------------------------------ */
/* proweniencja treści (ADR-0018)                                      */
/* ------------------------------------------------------------------ */

interface RawProvenance {
  author_text?: string | null
  author_music?: string | null
  translator?: string | null
  arrangement?: string | null
  death_dates?: string | null
  source_name?: string | null
  source_url?: string | null
  source_page?: string | null
  source_accessed_at?: string | null
  second_source_name?: string | null
  second_source_url?: string | null
  license_status?: string | null
  license_code?: string | null
  license_url?: string | null
  attribution?: string | null
  verified_at?: string | null
  verified_by?: string | null
  verification_note?: string | null
}

const toLicenseStatus = (value: string | null | undefined): LicenseStatus =>
  LICENSE_STATUSES.find((status) => status === value) ?? 'unknown'

const toProvenance = (raw: RawProvenance): ContentProvenance => ({
  authorText: text(raw.author_text),
  authorMusic: text(raw.author_music),
  translator: text(raw.translator),
  arrangement: text(raw.arrangement),
  deathDates: text(raw.death_dates),
  sourceName: text(raw.source_name),
  sourceUrl: text(raw.source_url),
  sourcePage: text(raw.source_page),
  sourceAccessedAt: date(raw.source_accessed_at),
  secondSourceName: text(raw.second_source_name),
  secondSourceUrl: text(raw.second_source_url),
  licenseStatus: toLicenseStatus(raw.license_status),
  licenseCode: text(raw.license_code),
  licenseUrl: text(raw.license_url),
  attribution: text(raw.attribution),
  verifiedAt: date(raw.verified_at),
  verifiedBy: text(raw.verified_by),
  verificationNote: text(raw.verification_note),
})

const toRawProvenance = (provenance: ContentProvenance | undefined): RawRecord => {
  if (!provenance) return {}
  return compact({
    author_text: provenance.authorText,
    author_music: provenance.authorMusic,
    translator: provenance.translator,
    arrangement: provenance.arrangement,
    death_dates: provenance.deathDates,
    source_name: provenance.sourceName,
    source_url: provenance.sourceUrl,
    source_page: provenance.sourcePage,
    source_accessed_at: provenance.sourceAccessedAt,
    second_source_name: provenance.secondSourceName,
    second_source_url: provenance.secondSourceUrl,
    license_status: provenance.licenseStatus,
    license_code: provenance.licenseCode,
    license_url: provenance.licenseUrl,
    attribution: provenance.attribution,
    verified_at: provenance.verifiedAt,
    verified_by: provenance.verifiedBy,
    verification_note: provenance.verificationNote,
  })
}

/* ------------------------------------------------------------------ */
/* songs                                                               */
/* ------------------------------------------------------------------ */

export const toSong = (record: unknown): Result<Song> => {
  const parsed = songRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  const lines: SongLine[] = raw.lines.map((line) => ({ text: line.text, chords: line.chords }))
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    slug: raw.slug,
    title: raw.title,
    author: text(raw.author),
    category: text(raw.category),
    tags: raw.tags ?? undefined,
    youtubeUrl: text(raw.youtube_url),
    lines,
    sortOrder: number(raw.sort_order),
    isPublished: bool(raw.is_published, true),
    provenance: toProvenance(raw),
    updatedAt: text(raw.updated),
  })
}

export const toRawSong = (song: Partial<Song>): RawRecord =>
  compact({
    pilgrimage: song.pilgrimage,
    slug: song.slug,
    title: song.title,
    author: song.author,
    category: song.category,
    tags: song.tags,
    youtube_url: song.youtubeUrl,
    lines: song.lines,
    sort_order: song.sortOrder,
    is_published: song.isPublished,
    ...toRawProvenance(song.provenance),
  })

/* ------------------------------------------------------------------ */
/* prayers                                                             */
/* ------------------------------------------------------------------ */

export const toPrayer = (record: unknown): Result<Prayer> => {
  const parsed = prayerRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    slug: raw.slug,
    title: raw.title,
    category: text(raw.category),
    subtitle: text(raw.subtitle),
    body: raw.body,
    sortOrder: number(raw.sort_order),
    isPublished: bool(raw.is_published, true),
    provenance: toProvenance(raw),
    updatedAt: text(raw.updated),
  })
}

export const toRawPrayer = (prayer: Partial<Prayer>): RawRecord =>
  compact({
    pilgrimage: prayer.pilgrimage,
    slug: prayer.slug,
    title: prayer.title,
    category: prayer.category,
    subtitle: prayer.subtitle,
    body: prayer.body,
    sort_order: prayer.sortOrder,
    is_published: prayer.isPublished,
    ...toRawProvenance(prayer.provenance),
  })

/* ------------------------------------------------------------------ */
/* plan_days                                                           */
/* ------------------------------------------------------------------ */

export const toPlanDay = (record: unknown): Result<PlanDay> => {
  const parsed = planDayRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    date: raw.date,
    dayNumber: raw.day_number,
    title: text(raw.title),
    route: text(raw.route),
    isPublished: bool(raw.is_published, true),
    groups: raw.groups ?? [],
    updatedAt: text(raw.updated),
  })
}

export const toRawPlanDay = (day: Partial<PlanDay>): RawRecord =>
  compact({
    pilgrimage: day.pilgrimage,
    date: day.date,
    day_number: day.dayNumber,
    title: day.title,
    route: day.route,
    is_published: day.isPublished,
    groups: day.groups,
  })

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

export const toEvent = (record: unknown): Result<PilgrimageEvent> => {
  const parsed = eventRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    day: raw.day,
    slug: raw.slug,
    title: raw.title,
    type: eventType(raw.type),
    startsAt: raw.starts_at,
    endsAt: text(raw.ends_at),
    placeName: text(raw.place_name),
    address: text(raw.address),
    lat: number(raw.lat),
    lng: number(raw.lng),
    description: text(raw.description),
    image: text(raw.image),
    tips: raw.tips ?? undefined,
    groups: raw.groups ?? [],
    contactName: text(raw.contact_name),
    contactRole: text(raw.contact_role),
    contactPhone: text(raw.contact_phone),
    sortOrder: number(raw.sort_order),
    updatedAt: text(raw.updated),
  })
}

export const toRawEvent = (event: Partial<PilgrimageEvent>): RawRecord =>
  compact({
    pilgrimage: event.pilgrimage,
    day: event.day,
    slug: event.slug,
    title: event.title,
    type: event.type,
    starts_at: event.startsAt,
    ends_at: event.endsAt,
    place_name: event.placeName,
    address: event.address,
    lat: event.lat,
    lng: event.lng,
    description: event.description,
    image: event.image,
    tips: event.tips,
    groups: event.groups,
    contact_name: event.contactName,
    contact_role: event.contactRole,
    contact_phone: event.contactPhone,
    sort_order: event.sortOrder,
  })

/* ------------------------------------------------------------------ */
/* map_points                                                          */
/* ------------------------------------------------------------------ */

export const toMapPoint = (record: unknown): Result<MapPoint> => {
  const parsed = mapPointRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    description: text(raw.description),
    lat: raw.lat,
    lng: raw.lng,
    category: text(raw.category),
    icon: text(raw.icon),
    isPublished: bool(raw.is_published, true),
    updatedAt: text(raw.updated),
  })
}

export const toRawMapPoint = (point: Partial<MapPoint>): RawRecord =>
  compact({
    pilgrimage: point.pilgrimage,
    name: point.name,
    description: point.description,
    lat: point.lat,
    lng: point.lng,
    category: point.category,
    icon: point.icon,
    is_published: point.isPublished,
  })

/* ------------------------------------------------------------------ */
/* map_routes - trasa łączy dwa punkty (ADR-0037)                       */
/* ------------------------------------------------------------------ */

export const toMapRoute = (record: unknown): Result<MapRoute> => {
  const parsed = mapRouteRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    description: text(raw.description),
    from: raw.from,
    to: raw.to,
    isPublished: bool(raw.is_published, false),
    sortOrder: number(raw.sort_order),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawMapRoute = (route: Partial<MapRoute>): RawRecord =>
  compact({
    pilgrimage: route.pilgrimage,
    name: route.name,
    description: route.description,
    from: route.from,
    to: route.to,
    is_published: route.isPublished,
    sort_order: route.sortOrder,
  })

/* ------------------------------------------------------------------ */
/* news                                                                */
/* ------------------------------------------------------------------ */

export const toNews = (record: unknown): Result<NewsItem> => {
  const parsed = newsRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    title: raw.title,
    body: raw.body,
    excerpt: text(raw.excerpt),
    image: text(raw.image),
    imageUrl: text(raw.image_url),
    file: text(raw.file),
    fileUrl: text(raw.file_url),
    linkUrl: text(raw.link_url),
    linkTitle: text(raw.link_title),
    isPublished: bool(raw.is_published, false),
    publishedAt: text(raw.published_at),
    authorName: text(raw.author_name),
    authorRole: text(raw.author_role),
    authorPhone: text(raw.author_phone),
    sortOrder: number(raw.sort_order),
    groups: raw.groups ?? [],
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawNews = (news: Partial<NewsItem>): RawRecord =>
  compact({
    pilgrimage: news.pilgrimage,
    title: news.title,
    body: news.body,
    excerpt: news.excerpt,
    image_url: news.imageUrl,
    file_url: news.fileUrl,
    link_url: news.linkUrl,
    link_title: news.linkTitle,
    is_published: news.isPublished,
    published_at: news.publishedAt,
    author_name: news.authorName,
    author_role: news.authorRole,
    author_phone: news.authorPhone,
    sort_order: news.sortOrder,
    groups: news.groups,
  })

/* ------------------------------------------------------------------ */
/* people - DANE OSOBOWE, wyłącznie panel                               */
/* ------------------------------------------------------------------ */

export const toPerson = (record: unknown): Result<Person> => {
  const parsed = personRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    role: text(raw.role),
    phone: text(raw.phone),
    email: text(raw.email),
    notes: text(raw.notes),
    sortOrder: number(raw.sort_order),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawPerson = (person: Partial<Person>): RawRecord =>
  compact({
    pilgrimage: person.pilgrimage,
    name: person.name,
    role: person.role,
    phone: person.phone,
    email: person.email,
    notes: person.notes,
    sort_order: person.sortOrder,
  })

/* ------------------------------------------------------------------ */
/* drive_links - linki do zasobów zewnętrznych (ADR-0068)              */
/* ------------------------------------------------------------------ */

export const toDriveLink = (record: unknown): Result<DriveLink> => {
  const parsed = driveLinkRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    description: raw.description,
    url: raw.url,
    groups: raw.groups ?? [],
    sortOrder: number(raw.sort_order),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawDriveLink = (link: Partial<DriveLink>): RawRecord =>
  compact({
    pilgrimage: link.pilgrimage,
    description: link.description,
    url: link.url,
    groups: link.groups,
    sort_order: link.sortOrder,
  })

/* ------------------------------------------------------------------ */
/* pilgrimage_documents - dokumenty pielgrzymki                         */
/* ------------------------------------------------------------------ */

export const toPilgrimageDocument = (record: unknown): Result<PilgrimageDocument> => {
  const parsed = pilgrimageDocumentRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    description: text(raw.description),
    file: text(raw.file),
    fileUrl: text(raw.file_url),
    sortOrder: number(raw.sort_order),
    isPublished: bool(raw.is_published, false),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawPilgrimageDocument = (document: Partial<PilgrimageDocument>): RawRecord =>
  compact({
    pilgrimage: document.pilgrimage,
    name: document.name,
    description: document.description,
    file_url: document.fileUrl,
    sort_order: document.sortOrder,
    is_published: document.isPublished,
  })

/* ------------------------------------------------------------------ */
/* recording_categories, recordings - nagrania audio (ADR-0069)         */
/* ------------------------------------------------------------------ */

export const toRecordingCategory = (record: unknown): Result<RecordingCategory> => {
  const parsed = recordingCategoryRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    pilgrimage: text(raw.pilgrimage),
    name: raw.name,
    description: text(raw.description),
    groups: raw.groups ?? [],
    sortOrder: number(raw.sort_order),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawRecordingCategory = (category: Partial<RecordingCategory>): RawRecord =>
  compact({
    pilgrimage: category.pilgrimage,
    name: category.name,
    description: category.description,
    groups: category.groups,
    sort_order: category.sortOrder,
  })

export const toRecording = (record: unknown): Result<Recording> => {
  const parsed = recordingRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    category: raw.category,
    title: raw.title,
    description: text(raw.description),
    sortOrder: number(raw.sort_order),
    audio: text(raw.audio),
    durationS: number(raw.duration_s),
    sizeBytes: number(raw.size_bytes),
    status: raw.status,
    error: text(raw.error),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawRecording = (recording: Partial<Recording>): RawRecord =>
  compact({
    category: recording.category,
    title: recording.title,
    description: recording.description,
    sort_order: recording.sortOrder,
  })

/* ------------------------------------------------------------------ */
/* user_points, favorites, push_subscriptions - DANE OSOBOWE            */
/* ------------------------------------------------------------------ */

export const toUserPoint = (record: unknown): Result<UserPoint> => {
  const parsed = userPointRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    user: raw.user,
    pilgrimage: raw.pilgrimage,
    name: raw.name,
    lat: raw.lat,
    lng: raw.lng,
    note: text(raw.note),
  })
}

export const toRawUserPoint = (point: Partial<UserPoint>): RawRecord =>
  compact({
    user: point.user,
    pilgrimage: point.pilgrimage,
    name: point.name,
    lat: point.lat,
    lng: point.lng,
    note: point.note,
  })

export const toFavorite = (record: unknown): Result<Favorite> => {
  const parsed = favoriteRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    user: raw.user,
    pilgrimage: raw.pilgrimage,
    itemType: raw.item_type,
    itemId: raw.item_id,
  })
}

export const toRawFavorite = (favorite: {
  user?: string
  pilgrimage?: string
  itemType?: string
  itemId?: string
}): RawRecord =>
  compact({
    user: favorite.user,
    pilgrimage: favorite.pilgrimage,
    item_type: favorite.itemType,
    item_id: favorite.itemId,
  })

export const toPushSubscription = (record: unknown): Result<PushSubscription> => {
  const parsed = pushSubscriptionRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    user: raw.user,
    pilgrimage: text(raw.pilgrimage),
    endpoint: raw.endpoint,
    p256dh: raw.p256dh,
    auth: raw.auth,
    userAgent: text(raw.user_agent),
    consentVersion: text(raw.consent_version) ?? '',
    consentAt: text(raw.consent_at) ?? '',
  })
}

export const toRawPushSubscription = (subscription: {
  user?: string
  pilgrimage?: string
  endpoint?: string
  p256dh?: string
  auth?: string
  userAgent?: string
  consentVersion?: string
  consentAt?: string
}): RawRecord =>
  compact({
    user: subscription.user,
    pilgrimage: subscription.pilgrimage,
    endpoint: subscription.endpoint,
    p256dh: subscription.p256dh,
    auth: subscription.auth,
    user_agent: subscription.userAgent,
    consent_version: subscription.consentVersion,
    consent_at: subscription.consentAt,
  })

/* ------------------------------------------------------------------ */
/* access_logs, email_messages - tylko odczyt                         */
/* ------------------------------------------------------------------ */

export const toAccessLog = (record: unknown): Result<AccessLog> => {
  const parsed = accessLogRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    user: text(raw.user),
    pilgrimage: text(raw.pilgrimage),
    action: raw.action,
    recordCount: number(raw.record_count),
    details: text(raw.details),
    created: text(raw.created),
    actorEmail: raw.expand?.user?.email,
    actorEmailMasked: raw.expand?.user?.email ? maskEmail(raw.expand.user.email) : undefined,
    pilgrimageName: raw.expand?.pilgrimage?.name,
  })
}

export const toEmailMessage = (record: unknown): Result<EmailMessage> => {
  const parsed = emailMessageRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    to: raw.to,
    template: raw.template,
    status: raw.status,
    error: text(raw.error),
    attempts: raw.attempts,
    pilgrimage: text(raw.pilgrimage),
    created: text(raw.created),
  })
}

/* ------------------------------------------------------------------ */
/* feedback - ANONIMOWE, BEZ RELACJI DO UŻYTKOWNIKA                    */
/* ------------------------------------------------------------------ */

/** Pusty string w polu select oznacza brak wyboru (tak zwraca PocketBase). */
const selectValue = <T extends string>(value: T | '' | null | undefined): T | undefined =>
  value === '' || value === null || value === undefined ? undefined : value

export const toFeedback = (record: unknown): Result<Feedback> => {
  const parsed = feedbackRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    source: raw.source,
    category: raw.category,
    message: raw.message,
    songSlug: text(raw.song_slug),
    songTitle: text(raw.song_title),
    university: selectValue(raw.university),
    universityOther: text(raw.university_other),
    gender: selectValue(raw.gender),
    age: selectValue(raw.age),
    createdAt: text(raw.created),
    updatedAt: text(raw.updated),
  })
}

export const toRawFeedback = (feedback: Partial<FeedbackInput>): RawRecord =>
  compact({
    source: feedback.source,
    category: feedback.category,
    message: feedback.message,
    song_slug: feedback.songSlug,
    song_title: feedback.songTitle,
    university: feedback.university,
    university_other: feedback.universityOther,
    gender: feedback.gender,
    age: feedback.age,
  })

export const toFeedbackSettings = (record: unknown): Result<FeedbackSettings> => {
  const parsed = feedbackSettingsRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  return ok({ anonymousEnabled: bool(parsed.data.anonymous_enabled, false) })
}

/* ------------------------------------------------------------------ */
/* chat - pokoje, wiadomości, reakcje, ankiety (ADR-0048)             */
/* ------------------------------------------------------------------ */

const parseStringList = (raw: unknown): string[] => {
  if (Array.isArray(raw)) {
    return raw.filter((x): x is string => typeof x === 'string' && x.length > 0)
  }
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (!t) return []
    if (t.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(t)
        if (Array.isArray(parsed)) {
          return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)
        }
      } catch {
        return []
      }
    }
    return t
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  }
  return []
}

const parseRecordObject = (raw: unknown): Record<string, unknown> | undefined => {
  if (!raw) return undefined
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (!t || !t.startsWith('{')) return undefined
    try {
      obj = JSON.parse(t)
    } catch {
      return undefined
    }
  }
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    return Object.fromEntries(Object.entries(obj))
  }
  return undefined
}

const toStringMap = (raw: unknown): Record<string, string> | undefined => {
  const rec = parseRecordObject(raw)
  if (!rec) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'string' && v.length > 0) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const toRoomType = (raw: string | null | undefined, hasGroup: boolean): ChatRoomType => {
  if (raw === 'pilgrimage' || raw === 'group' || raw === 'direct') return raw
  return hasGroup ? 'group' : 'pilgrimage'
}

const toSystemKind = (raw: string | null | undefined): ChatSystemKind | undefined => {
  if (raw === 'history_shared' || raw === 'room_info' || raw === 'pin_added' || raw === 'attendance') {
    return raw
  }
  return undefined
}

export const buildPinExpiresAt = (preset: ChatPinExpiryPreset, now = new Date()): string => {
  if (preset === 'never') return ''
  const hours = preset === '24h' ? 24 : preset === '7d' ? 24 * 7 : 24 * 30
  return new Date(now.getTime() + hours * 3600 * 1000).toISOString()
}

export const toChatRoom = (record: unknown): Result<ChatRoom> => {
  const parsed = chatRoomRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  const group = text(raw.group)
  const roomType = toRoomType(raw.room_type, !!group)
  return ok({
    id: raw.id,
    pilgrimage: raw.pilgrimage,
    group,
    roomType,
    dmParticipants: parseStringList(raw.dm_participants),
    dmPairKey: text(raw.dm_pair_key),
    dmLabels: toStringMap(raw.dm_labels),
    name: raw.name,
    description: text(raw.description),
    lastMessageAt: timestamp(raw.last_message_at),
    created: timestamp(raw.created),
    updated: timestamp(raw.updated),
  })
}

export const toChatMessage = (record: unknown): Result<ChatMessage> => {
  const parsed = chatMessageRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.filter((x): x is string => typeof x === 'string')
    : []
  const linkUrls = Array.isArray(raw.link_urls)
    ? raw.link_urls.filter((x): x is string => typeof x === 'string')
    : []
  const group = text(raw.group)
  const metaObj = parseRecordObject(raw.system_meta)
  const systemMeta: ChatSystemMeta | undefined = metaObj ? metaObj : undefined
  return ok({
    id: raw.id,
    room: raw.room,
    author: raw.author,
    authorName: raw.author_name,
    body: text(raw.body) ?? '',
    ciphertext: text(raw.ciphertext),
    iv: text(raw.iv),
    keyVersion: number(raw.key_version) ?? 0,
    type: raw.type,
    attachments,
    linkUrls,
    poll: text(raw.poll),
    pilgrimage: raw.pilgrimage,
    group,
    roomType: raw.room_type ? toRoomType(raw.room_type, !!group) : undefined,
    dmParticipants: parseStringList(raw.dm_participants),
    replyTo: text(raw.reply_to),
    replyPreview: text(raw.reply_preview),
    replyAuthorName: text(raw.reply_author_name),
    mentions: parseStringList(raw.mentions),
    systemKind: toSystemKind(raw.system_kind),
    systemMeta,
    deletedAt: text(raw.deleted_at),
    deletedBy: text(raw.deleted_by),
    created: timestamp(raw.created),
    updated: timestamp(raw.updated),
  })
}

export const toChatUserKey = (record: unknown): Result<ChatUserKey> => {
  const parsed = chatUserKeyRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({ id: raw.id, user: raw.user, publicKey: raw.public_key })
}

export const toChatRoomKey = (record: unknown): Result<ChatRoomKey> => {
  const parsed = chatRoomKeyRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    room: raw.room,
    user: raw.user,
    keyVersion: raw.key_version,
    wrappedKey: raw.wrapped_key,
    createdBy: raw.created_by,
    epochRoot: raw.epoch_root === true,
  })
}

export const toChatMentionGroup = (record: unknown): Result<ChatMentionGroup> => {
  const parsed = chatMentionGroupRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    room: raw.room,
    tag: raw.tag,
    members: parseStringList(raw.members),
    createdBy: text(raw.created_by),
  })
}

export const toChatPin = (record: unknown): Result<ChatPin> => {
  const parsed = chatPinRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  const group = text(raw.group)
  return ok({
    id: raw.id,
    room: raw.room,
    message: text(raw.message),
    pilgrimage: raw.pilgrimage,
    group,
    roomType: raw.room_type ? toRoomType(raw.room_type, !!group) : undefined,
    dmParticipants: parseStringList(raw.dm_participants),
    kind: raw.kind,
    title: text(raw.title),
    body: raw.body,
    mapPoint: text(raw.map_point),
    author: raw.author,
    authorName: raw.author_name,
    expiresAt: timestamp(raw.expires_at),
    eventAt: timestamp(raw.event_at),
    created: timestamp(raw.created),
    updated: timestamp(raw.updated),
  })
}

const isChatRoomColor = (value: string): value is ChatRoomColor =>
  (CHAT_ROOM_COLORS as readonly string[]).includes(value)

export const toChatRoomPref = (record: unknown): Result<ChatRoomPref> => {
  const parsed = chatRoomPrefRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  const rawColor = text(raw.color) ?? ''
  const color: ChatRoomColor | '' = isChatRoomColor(rawColor) ? rawColor : ''
  return ok({
    id: raw.id,
    room: raw.room,
    user: raw.user,
    muted: bool(raw.muted, false),
    folder: text(raw.folder),
    color,
    lastSharedAt: timestamp(raw.last_shared_at),
    created: timestamp(raw.created),
    updated: timestamp(raw.updated),
  })
}

export const toChatDirectoryResponse = (record: unknown): Result<ChatDirectoryResponse> => {
  const parsed = chatDirectoryResponseSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    items: raw.items.map((item) => ({
      userId: item.userId,
      displayName: item.displayName,
      roleLabel: item.roleLabel,
      groupId: text(item.groupId),
      groupName: text(item.groupName),
      isStaff: item.isStaff,
      contactPhone: text(item.contactPhone),
    })),
    pilgrimagePhone: text(raw.pilgrimagePhone),
    groupPhones: raw.groupPhones,
  })
}

export const toChatReaction = (record: unknown): Result<ChatReaction> => {
  const parsed = chatReactionRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    message: raw.message,
    user: raw.user,
    emoji: raw.emoji,
    created: timestamp(raw.created),
  })
}

export const toChatPoll = (record: unknown): Result<ChatPoll> => {
  const parsed = chatPollRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    room: raw.room,
    author: raw.author,
    question: raw.question,
    options: raw.options.map((o) => ({ id: String(o.id), label: String(o.label) })),
    multi: bool(raw.multi, false),
    closesAt: timestamp(raw.closes_at),
    created: timestamp(raw.created),
  })
}

export const toChatPollVote = (record: unknown): Result<ChatPollVote> => {
  const parsed = chatPollVoteRecordSchema.safeParse(record)
  if (!parsed.success) return fail(validationError(parsed.error))
  const raw = parsed.data
  return ok({
    id: raw.id,
    poll: raw.poll,
    user: raw.user,
    optionId: raw.option_id,
    created: timestamp(raw.created),
  })
}

export const toRawChatMessage = (msg: {
  room: string
  body?: string
  ciphertext?: string
  iv?: string
  keyVersion?: number
  type?: string
  poll?: string
  pilgrimage: string
  group?: string
  replyTo?: string
  mentions?: string[]
}): RawRecord =>
  compact({
    room: msg.room,
    body: msg.body,
    ciphertext: msg.ciphertext,
    iv: msg.iv,
    key_version: msg.keyVersion,
    type: msg.type ?? 'text',
    poll: msg.poll,
    pilgrimage: msg.pilgrimage,
    group: msg.group || undefined,
    reply_to: msg.replyTo || undefined,
    mentions: msg.mentions && msg.mentions.length > 0 ? msg.mentions : undefined,
  })
