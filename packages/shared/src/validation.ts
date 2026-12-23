/**
 * Walidacja danych WEJŚCIOWYCH (formularze, żądania API) - zod.
 * Dane z `JSON.parse`, z formularza i z `localStorage` są `unknown`,
 * dopóki nie przejdą walidacji.
 *
 * KONTRAKT (ADR-0014 § 4.2): schemat formularza jest OSOBNY od schematu rekordu.
 * Schematy surowych rekordów (snake_case) żyją w `./schemas/records.ts`,
 * a model domenowy powstaje w `./mappers`.
 *
 * Komunikaty błędów to KLUCZE i18n (`validation.*`), nie gotowe zdania.
 */
import { z } from 'zod'
import { canPublishContent, LICENSE_STATUSES } from './provenance.js'
import type { ContentProvenance } from './provenance.js'
import type { FeedbackInput, User } from './types.js'

/* ------------------------------------------------------------------ */
/* Elementy wspólne                                                    */
/* ------------------------------------------------------------------ */

const PHONE_ALLOWED_CHARS_RE = /^[+\d\s()-]+$/

/** Polskie numery: 9 cyfr po usunięciu białych znaków/myślników i opcjonalnego prefiksu `+48`/`0048`/`0`. */
const hasValidPlPhoneDigits = (value: string): boolean => {
  if (!PHONE_ALLOWED_CHARS_RE.test(value)) return false
  let digits = value.replace(/\D/g, '')
  if (digits.startsWith('0048')) digits = digits.slice(4)
  else if (digits.startsWith('48') && digits.length > 9) digits = digits.slice(2)
  else if (digits.startsWith('0') && digits.length === 10) digits = digits.slice(1)
  return digits.length === 9
}

export const emailSchema = z.string().trim().min(1, 'validation.email').email('validation.email')
export const phoneSchema = z
  .string()
  .trim()
  .min(1, 'validation.phone')
  .max(40, 'validation.phone')
  .refine(hasValidPlPhoneDigits, 'validation.phone')
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'validation.otp')

/* ------------------------------------------------------------------ */
/* PESEL (F-10) - 11 cyfr + suma kontrolna                             */
/* ------------------------------------------------------------------ */

const peselWeights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]

const hasValidPeselChecksum = (value: string): boolean => {
  const digits = value.split('').map(Number)
  const sum = peselWeights.reduce((acc, weight, index) => acc + weight * (digits[index] ?? 0), 0)
  return (10 - (sum % 10)) % 10 === digits[10]
}

/**
 * PESEL jest opcjonalny, ale podany musi mieć 11 cyfr i dobrą sumę kontrolną.
 * Pusty string to brak numeru (formularz wysyła pusty input).
 * Klucz `validation.pesel` już istniał przy tym polu - jego tekst w locale
 * dotyczy nie-zbierania numeru i wymaga poprawy w obszarze locale.
 */
const peselSchema = z
  .union([
    z
      .string()
      .trim()
      .regex(/^\d{11}$/, 'validation.pesel')
      .refine(hasValidPeselChecksum, 'validation.pesel'),
    z.literal(''),
  ])
  .optional()

const optionalText = (max: number, message: string) => z.string().trim().max(max, message).optional()

const httpUrl = (message: string) =>
  z
    .string()
    .trim()
    .max(512)
    .refine((value) => /^https?:\/\//.test(value), message)
    .optional()

const isoDate = (message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .optional()

const shirtSize = z.enum(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'])
const participantStatus = z.enum(['pending', 'confirmed', 'waitlist', 'cancelled'])
const userRole = z.enum(['user', 'admin', 'opiekun'])
const pilgrimageStatus = z.enum(['draft', 'published', 'archived'])
const eventType = z.enum(['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other'])

/* ------------------------------------------------------------------ */
/* Sesja - rekord użytkownika zapisany w localStorage                   */
/* ------------------------------------------------------------------ */

export const userSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  name: optionalText(120, 'validation.name'),
  phone: optionalText(40, 'validation.phone'),
  role: userRole,
  activePilgrimage: z.string().optional(),
  assignedPilgrimage: z.string().optional(),
  guardianGroup: z.string().optional(),
  isSuperadmin: z.boolean().optional(),
  consentMarketing: z.boolean(),
  lastLoginAt: z.string().optional(),
}) satisfies z.ZodType<User>

/* ------------------------------------------------------------------ */
/* Logowanie OTP (F-07, F-08)                                          */
/* ------------------------------------------------------------------ */

/** Żądanie kodu OTP - adres jest jedynym identyfikatorem logowania. */
export const otpRequestSchema = z.object({
  email: emailSchema,
  name: optionalText(120, 'validation.name'),
  phone: optionalText(40, 'validation.phone'),
})
export type OtpRequest = z.infer<typeof otpRequestSchema>

/** Weryfikacja kodu OTP (`password` to nazwa pola w API PocketBase). */
export const otpVerifySchema = z.object({
  otpId: z.string().min(1, 'validation.required'),
  password: otpCodeSchema,
})
export type OtpVerify = z.infer<typeof otpVerifySchema>

/* ------------------------------------------------------------------ */
/* Zapis na pielgrzymkę (F-10)                                         */
/* ------------------------------------------------------------------ */

/**
 * Formularz zapisu - model pól jest zgodny z `participants`
 * (`docs/architecture/model-danych.md` § 3.4).
 */
export const signupSchema = z.object({
  pilgrimageId: z.string().min(1, 'validation.pilgrimage'),
  firstName: z.string().trim().min(1, 'validation.firstName').max(80, 'validation.firstName'),
  lastName: z.string().trim().min(1, 'validation.lastName').max(80, 'validation.lastName'),
  email: emailSchema,
  phone: phoneSchema,
  birthDate: z.union([isoDate('validation.date'), z.literal('')]),
  pesel: peselSchema,
  address: optionalText(200, 'validation.address'),
  militaryUnit: z.string().trim().min(1, 'validation.militaryUnit').max(120, 'validation.militaryUnit'),
  rank: z.string().trim().min(1, 'validation.rank').max(80, 'validation.rank'),
  position: z.string().trim().min(1, 'validation.position').max(120, 'validation.position'),
  consentProcessing: z.literal(true, { error: 'validation.consentProcessing' }),
  consentImage: z.literal(true, { error: 'validation.consentImage' }),
})
export type SignupInput = z.infer<typeof signupSchema>

/** Ten sam schemat co `signupSchema` - nazwa z kontraktu F-10. */
export const registrationFormSchema = signupSchema
export type RegistrationFormInput = SignupInput

/** Pola uczestnika, które może zmienić sam (F-11). */
export const participantEditSchema = z.object({
  phone: phoneSchema.optional(),
  shirtSize: shirtSize.nullish(),
  healthNotes: optionalText(1000, 'validation.healthNotes'),
  emergencyContactName: optionalText(120, 'validation.emergencyContact'),
  emergencyContactPhone: optionalText(40, 'validation.emergencyContact'),
})
export type ParticipantEditInput = z.infer<typeof participantEditSchema>

/** Pola uczestnika edytowane przez organizatora w panelu (E3-05). */
export const participantAdminEditSchema = participantEditSchema.extend({
  status: participantStatus,
  groupId: z.string().nullable().optional(),
  notes: optionalText(1000, 'validation.notes'),
  // Pola z formularza zapisu (edytowalne przez organizatora):
  // imię, nazwisko, e-mail, telefon, data urodzenia, jednostka, stopień, stanowisko.
  firstName: z.string().trim().min(1, 'validation.firstName').max(80, 'validation.firstName').optional(),
  lastName: z.string().trim().min(1, 'validation.lastName').max(80, 'validation.lastName').optional(),
  email: emailSchema.optional(),
  birthDate: z.union([isoDate('validation.date'), z.literal('')]).optional(),
  // Pola wojskowe: pusty string to brak wartości (rekordy historyczne),
  // nie błąd - patch traktuje go jak brak zmiany.
  militaryUnit: z
    .union([
      z.string().trim().min(1, 'validation.militaryUnit').max(120, 'validation.militaryUnit'),
      z.literal(''),
    ])
    .optional(),
  rank: z
    .union([z.string().trim().min(1, 'validation.rank').max(80, 'validation.rank'), z.literal('')])
    .optional(),
  position: z
    .union([z.string().trim().min(1, 'validation.position').max(120, 'validation.position'), z.literal('')])
    .optional(),
})
export type ParticipantAdminEditInput = z.infer<typeof participantAdminEditSchema>

/* ------------------------------------------------------------------ */
/* Treści organizatora (panel, E3)                                      */
/* ------------------------------------------------------------------ */

/** Pielgrzymka - formularz organizatora. */
export const pilgrimageFormSchema = z.object({
  name: z.string().trim().min(1, 'validation.name').max(200, 'validation.name'),
  slug: z.string().trim().min(1, 'validation.slug').max(120, 'validation.slug'),
  edition: z.number({ error: 'validation.edition' }),
  startDate: z.string().min(1, 'validation.startDate'),
  endDate: z.string().min(1, 'validation.endDate'),
  description: optionalText(20000, 'validation.description'),
  heroImage: z.string().optional(),
  status: pilgrimageStatus,
  enrollmentOpen: z.boolean(),
  enrollmentOpensAt: z.string().optional(),
  enrollmentClosesAt: z.string().optional(),
  capacity: z.number().optional(),
  contactName: optionalText(120, 'validation.name'),
  contactPhone: optionalText(40, 'validation.phone'),
  contactEmail: emailSchema.optional(),
  privacyPolicyUrl: httpUrl('validation.sourceUrl'),
  collectPesel: z.boolean().default(false),
  /** ADR-0117: czat całej pielgrzymki; brak pola = włączony. */
  chatDisabled: z.boolean().default(false),
  // Przesunięcie czystki danych w miesiącach ponad `end_date + 14 dni` (ADR-0085).
  retentionMonths: z.number({ error: 'validation.retentionMonths' }).default(0),
  icalToken: z.string().optional(),
})
export type PilgrimageFormInput = z.infer<typeof pilgrimageFormSchema>

export const groupFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  name: z.string().trim().min(1, 'validation.name').max(120, 'validation.name'),
  leaderName: optionalText(120, 'validation.leaderName'),
  leaderPhone: optionalText(40, 'validation.leaderPhone'),
  /** Opiekun jako link do uczestnika tej pielgrzymki (ADR-0041). */
  leaderParticipantId: z.string().trim().min(1, 'validation.required').max(32).optional(),
  color: optionalText(32, 'validation.color'),
  capacity: z.number().optional(),
  sortOrder: z.number().optional(),
})
export type GroupFormInput = z.infer<typeof groupFormSchema>

/** Proweniencja treści (ADR-0018) - te same pola dla pieśni i modlitw. */
export const contentProvenanceSchema = z.object({
  authorText: optionalText(200, 'validation.author'),
  authorMusic: optionalText(200, 'validation.author'),
  translator: optionalText(200, 'validation.author'),
  arrangement: optionalText(200, 'validation.author'),
  deathDates: optionalText(300, 'validation.deathDates'),
  sourceName: optionalText(300, 'validation.sourceName'),
  sourceUrl: httpUrl('validation.sourceUrl'),
  sourcePage: optionalText(120, 'validation.sourcePage'),
  sourceAccessedAt: isoDate('validation.sourceAccessedAt'),
  secondSourceName: optionalText(300, 'validation.sourceName'),
  secondSourceUrl: httpUrl('validation.sourceUrl'),
  licenseStatus: z.enum(LICENSE_STATUSES, { error: 'validation.licenseStatus' }),
  licenseCode: optionalText(120, 'validation.licenseCode'),
  licenseUrl: httpUrl('validation.licenseUrl'),
  attribution: optionalText(1000, 'validation.attribution'),
  verifiedAt: isoDate('validation.verifiedAt'),
  verifiedBy: optionalText(160, 'validation.verifiedBy'),
  verificationNote: optionalText(4000, 'validation.verificationNote'),
})

const requirePublishedProvenance = (
  data: { isPublished?: boolean; provenance?: ContentProvenance },
  ctx: z.RefinementCtx,
): void => {
  if (!data.isPublished) return
  if (canPublishContent(data.provenance)) return
  ctx.addIssue({
    code: 'custom',
    path: ['provenance', 'licenseStatus'],
    message: 'validation.provenanceRequired',
  })
}

export const songFormSchema = z
  .object({
    pilgrimage: z.string().min(1, 'validation.pilgrimage'),
    slug: z.string().trim().min(1, 'validation.slug').max(160, 'validation.slug'),
    title: z.string().trim().min(1, 'validation.title').max(200, 'validation.title'),
    author: optionalText(120, 'validation.author'),
    category: optionalText(80, 'validation.category'),
    tags: z.array(z.string()).optional(),
    lines: z
      .array(
        z.object({
          text: z.string(),
          chords: z.string(),
        }),
      )
      .min(1, 'validation.lines'),
    sortOrder: z.number().optional(),
    isPublished: z.boolean().optional(),
    provenance: contentProvenanceSchema.optional(),
  })
  .superRefine(requirePublishedProvenance)
export type SongFormInput = z.infer<typeof songFormSchema>

export const prayerFormSchema = z
  .object({
    pilgrimage: z.string().min(1, 'validation.pilgrimage'),
    slug: z.string().trim().min(1, 'validation.slug').max(160, 'validation.slug'),
    title: z.string().trim().min(1, 'validation.title').max(200, 'validation.title'),
    category: optionalText(80, 'validation.category'),
    subtitle: optionalText(200, 'validation.subtitle'),
    body: z.string().trim().min(1, 'validation.body'),
    sortOrder: z.number().optional(),
    isPublished: z.boolean().optional(),
    provenance: contentProvenanceSchema.optional(),
  })
  .superRefine(requirePublishedProvenance)
export type PrayerFormInput = z.infer<typeof prayerFormSchema>

export const planDayFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  date: z.string().min(1, 'validation.date'),
  dayNumber: z.number({ error: 'validation.dayNumber' }),
  title: optionalText(200, 'validation.title'),
  route: optionalText(500, 'validation.route'),
  isPublished: z.boolean().optional(),
  groups: z.array(z.string()).optional(),
})
export type PlanDayFormInput = z.infer<typeof planDayFormSchema>

export const eventFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  day: z.string().min(1, 'validation.pilgrimage'),
  slug: z.string().trim().min(1, 'validation.slug').max(160, 'validation.slug'),
  title: z.string().trim().min(1, 'validation.title').max(200, 'validation.title'),
  type: eventType,
  startsAt: z.string().min(1, 'validation.startAt'),
  endsAt: z.string().optional(),
  placeName: optionalText(200, 'validation.place'),
  address: optionalText(300, 'validation.address'),
  lat: z.number().optional(),
  lng: z.number().optional(),
  description: optionalText(20000, 'validation.description'),
  image: optionalText(512, 'validation.image'),
  tips: z.array(z.string()).optional(),
  groups: z.array(z.string()).optional(),
  contactName: optionalText(120, 'validation.name'),
  contactRole: optionalText(120, 'validation.role'),
  contactPhone: optionalText(40, 'validation.phone'),
  sortOrder: z.number().optional(),
})
export type EventFormInput = z.infer<typeof eventFormSchema>

export const mapPointFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  name: z.string().trim().min(1, 'validation.name').max(200, 'validation.name'),
  description: optionalText(2000, 'validation.description'),
  lat: z.number({ error: 'validation.lat' }).min(-90, 'validation.lat').max(90, 'validation.lat'),
  lng: z.number({ error: 'validation.lng' }).min(-180, 'validation.lng').max(180, 'validation.lng'),
  // Kategoria celowo wolnym tekstem (ADR-0037) - bez enuma, zgodnie z decyzją.
  category: optionalText(80, 'validation.category'),
  icon: optionalText(64, 'validation.icon'),
  isPublished: z.boolean().optional(),
})
export type MapPointFormInput = z.infer<typeof mapPointFormSchema>

/**
 * Trasa mapy (ADR-0037): `from != to` (zapętlenie odrzucane).
 * Przynależność obu punktów do pielgrzymki trasy sprawdza hook serwera
 * (`apps/api/hooks/mapRoutesValidate.pb.js`) - formularz nie ma tych danych.
 */
export const mapRouteFormSchema = z
  .object({
    pilgrimage: z.string().min(1, 'validation.pilgrimage'),
    name: z.string().trim().min(1, 'validation.name').max(160, 'validation.name'),
    description: optionalText(1000, 'validation.description'),
    from: z.string().min(1, 'validation.required'),
    to: z.string().min(1, 'validation.required'),
    sortOrder: z.number().optional(),
    isPublished: z.boolean().optional(),
  })
  .refine((data) => data.from !== data.to, {
    message: 'validation.route',
    path: ['to'],
  })
export type MapRouteFormInput = z.infer<typeof mapRouteFormSchema>

/* ------------------------------------------------------------------ */
/* Ogłoszenia i osoby/kontakty (panel oraz aplikacja pielgrzyma)        */
/* ------------------------------------------------------------------ */

/** Osoba/kontakt wielokrotnego użytku - email opcjonalny (pusty string dozwolony). */
export const personFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  name: z.string().trim().min(1, 'validation.name').max(160, 'validation.name'),
  role: optionalText(120, 'validation.role'),
  phone: optionalText(40, 'validation.phone'),
  email: z.union([emailSchema, z.literal('')]).optional(),
  notes: optionalText(1000, 'validation.notes'),
  sortOrder: z.number().optional(),
})
export type PersonFormInput = z.infer<typeof personFormSchema>

/** Ogłoszenie pielgrzymki - tytuł i treść wymagane, adresy tylko http(s). */
export const newsFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  title: z.string().trim().min(1, 'validation.title').max(200, 'validation.title'),
  body: z.string().trim().min(1, 'validation.body').max(20000, 'validation.body'),
  excerpt: optionalText(500, 'validation.description'),
  imageUrl: httpUrl('validation.sourceUrl'),
  fileUrl: httpUrl('validation.sourceUrl'),
  linkUrl: httpUrl('validation.sourceUrl'),
  linkTitle: optionalText(200, 'validation.title'),
  isPublished: z.boolean().optional(),
  publishedAt: z.string().optional(),
  authorName: optionalText(120, 'validation.author'),
  authorRole: optionalText(120, 'validation.role'),
  authorPhone: optionalText(40, 'validation.phone'),
  sortOrder: z.number().optional(),
  groups: z.array(z.string()).max(50).optional(),
})
export type NewsFormInput = z.infer<typeof newsFormSchema>

/** Adres dokumentu: pełny http(s) albo ścieżka publiczna w aplikacji (`/documents/...`). */
const documentUrl = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (value) => value === '' || /^https?:\/\//.test(value) || value.startsWith('/'),
    'validation.sourceUrl',
  )
  .optional()

/** Dokument pielgrzymki - nazwa wymagana, plik opcjonalny (może być link). */
export const pilgrimageDocumentFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  name: z.string().trim().min(1, 'validation.name').max(200, 'validation.name'),
  description: optionalText(1000, 'validation.description'),
  fileUrl: documentUrl,
  sortOrder: z.number().optional(),
  isPublished: z.boolean().optional(),
})
export type PilgrimageDocumentFormInput = z.infer<typeof pilgrimageDocumentFormSchema>

/* ------------------------------------------------------------------ */
/* Linki do dysku per grupa (ADR-0068)                                  */
/* ------------------------------------------------------------------ */

/** Tylko http(s) - ta sama reguła co `drive_links.url` po stronie API (`javascript:` odrzucone). */
export const isDriveLinkUrl = (value: string): boolean => /^https?:\/\/\S+$/i.test(value)

const driveLinkUrl = z
  .string()
  .trim()
  .min(1, 'driveLinks.urlError')
  .max(2000, 'driveLinks.urlError')
  .refine(isDriveLinkUrl, 'driveLinks.urlError')

export const driveLinkFormSchema = z.object({
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  description: z
    .string()
    .trim()
    .min(1, 'driveLinks.descriptionError')
    .max(300, 'driveLinks.descriptionError'),
  url: driveLinkUrl,
  groups: z.array(z.string()).max(50),
  sortOrder: z.number().optional(),
})
export type DriveLinkFormInput = z.infer<typeof driveLinkFormSchema>

/* ------------------------------------------------------------------ */
/* Anonimowy feedback (ADR-0024)                                        */
/* ------------------------------------------------------------------ */

/**
 * Formularz opinii - słowniki zgodne z `FeedbackInput` (`types.ts`)
 * i rekordem `feedback` (`schemas/records.ts`).
 * Klucz `validation.title` przy `universityOther` jest tymczasowy
 * (limit 200 się zgadza) - tekst do poprawy w obszarze locale.
 */
export const feedbackFormSchema = z
  .object({
    source: z.enum(['song_report', 'anonymous_survey']),
    category: z.enum([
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
    ]),
    message: z.string().trim().min(3, 'validation.body').max(10000, 'validation.body'),
    songSlug: optionalText(160, 'validation.slug'),
    songTitle: optionalText(200, 'validation.title'),
    university: z.enum(['wat', 'law', 'awl', 'amw', 'umed', 'other', 'not_specified']).optional(),
    universityOther: optionalText(200, 'validation.title'),
    gender: z.enum(['female', 'male', 'other', 'not_specified']).optional(),
    age: z
      .enum(['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus', 'not_specified'])
      .optional(),
  })
  .refine((data) => data.university !== 'other' || (data.universityOther?.trim().length ?? 0) > 0, {
    message: 'validation.required',
    path: ['universityOther'],
  }) satisfies z.ZodType<FeedbackInput>
export type FeedbackFormInput = z.infer<typeof feedbackFormSchema>

/* ------------------------------------------------------------------ */
/* Czat (ADR-0048)                                                      */
/* ------------------------------------------------------------------ */

export const chatMessageBodySchema = z.string().trim().max(4000, 'validation.body')
export const chatMessageTypeSchema = z.enum(['text', 'image', 'video', 'audio', 'file', 'poll'])

export const chatSendSchema = z.object({
  room: z.string().min(1, 'validation.room'),
  body: chatMessageBodySchema.optional().default(''),
  type: chatMessageTypeSchema.default('text'),
  pilgrimage: z.string().min(1, 'validation.pilgrimage'),
  group: z.string().optional(),
  poll: z.string().optional(),
  replyTo: z.string().optional(),
  mentions: z.array(z.string()).optional(),
})
export type ChatSendInput = z.infer<typeof chatSendSchema>

export const chatPinKindSchema = z.enum(['pin', 'announcement', 'reminder'])
export const chatPinExpiryPresetSchema = z.enum(['24h', '7d', '30d', 'never'])

export const chatPinCreateSchema = z.object({
  room: z.string().min(1, 'validation.room'),
  message: z.string().optional(),
  kind: chatPinKindSchema.default('announcement'),
  title: optionalText(160, 'validation.title'),
  body: z.string().trim().min(1, 'validation.body').max(1200, 'validation.body'),
  mapPoint: z.string().optional(),
  expiresPreset: chatPinExpiryPresetSchema.optional().default('7d'),
  eventAt: z.string().optional(),
})
export type ChatPinCreateInput = z.infer<typeof chatPinCreateSchema>
// ADR-0049 pin schema above
// (ChatSendInput już wyeksportowane wyżej)

export const chatReactionSchema = z.object({
  message: z.string().min(1),
  emoji: z.string().min(1).max(32),
})
export type ChatReactionInput = z.infer<typeof chatReactionSchema>

export const chatPollVoteSchema = z.object({
  poll: z.string().min(1),
  optionId: z.string().min(1).max(64),
})
export type ChatPollVoteInput = z.infer<typeof chatPollVoteSchema>

export const chatPollSchema = z.object({
  room: z.string().min(1),
  question: z.string().trim().min(1).max(300),
  options: z
    .array(z.object({ id: z.string().min(1), label: z.string().trim().min(1).max(120) }))
    .min(2)
    .max(10),
  multi: z.boolean().optional().default(false),
})
export type ChatPollInput = z.infer<typeof chatPollSchema>

// Tryb widoku panelu organizatora (issue #337): edycja albo podgląd.
export const adminViewModeSchema = z.enum(['edit', 'preview'])
export type AdminViewMode = z.infer<typeof adminViewModeSchema>
