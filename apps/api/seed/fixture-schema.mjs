// T-04: walidacja tests/fixtures/seed.fixture.json przez zod.
// Błąd w fiksturze zatrzymuje seed PRZED zapisem, z czytelnym wskazaniem pola
// (np. `participants[3].email`). Relacje to klucze naturalne: pilgrimage → slug,
// group → nazwa, wydarzenia → day_number (seed.mjs zamienia je na id).
import { z } from 'zod'

const slug = z.string().min(1).max(120)
const name = (max = 200) => z.string().min(1).max(max)
const optionalText = (max = 5000) => z.string().max(max).nullish()
const isoDate = z.string().min(1).max(64)
const lat = z.number().min(-90).max(90)
const lng = z.number().min(-180).max(180)

const pilgrimageEntry = z
  .object({
    slug,
    name: name(200),
    edition: z.number().int(),
    start_date: isoDate,
    end_date: isoDate,
    description: optionalText(20000),
    status: z.enum(['draft', 'published', 'archived']),
    enrollment_open: z.boolean(),
    enrollment_opens_at: isoDate.nullish(),
    enrollment_closes_at: isoDate.nullish(),
    capacity: z.number().int().positive().nullish(),
    contact_name: z.string().max(120).nullish(),
    contact_phone: z.string().max(40).nullish(),
    contact_email: z.string().max(320).nullish(),
    collect_pesel: z.boolean(),
    retention_months: z.number().int().nonnegative(),
  })
  .strict()

const groupEntry = z
  .object({
    pilgrimage: slug,
    name: name(120),
    leader_name: z.string().max(120).nullish(),
    leader_phone: z.string().max(40).nullish(),
    color: z.string().max(32).nullish(),
    capacity: z.number().int().positive().nullish(),
    sort_order: z.number().int().nullish(),
  })
  .strict()

const participantEntry = z
  .object({
    pilgrimage: slug,
    group: name(120).nullish(),
    first_name: name(80),
    last_name: name(80),
    email: z.string().min(1).max(320),
    phone: z.string().min(1).max(40),
    birth_date: isoDate.nullish(),
    pesel: z.string().max(11).nullish(),
    address: z.string().max(200).nullish(),
    shirt_size: z.enum(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']).nullish(),
    health_notes: z.string().max(1000).nullish(),
    emergency_contact_name: z.string().max(120).nullish(),
    emergency_contact_phone: z.string().max(40).nullish(),
    status: z.enum(['pending', 'confirmed', 'waitlist', 'cancelled']),
    notes: z.string().max(1000).nullish(),
    consent_processing: z.boolean().nullish(),
    consent_health: z.boolean().nullish(),
    consent_image: z.boolean().nullish(),
    consent_version: z.string().max(32).nullish(),
    consent_at: isoDate.nullish(),
    consent_source: z.enum(['web', 'paper']).nullish(),
    consent_ip_hash: z.string().max(128).nullish(),
  })
  .strict()

const songEntry = z
  .object({
    pilgrimage: slug,
    slug,
    title: name(200),
    author: z.string().max(120).nullish(),
    category: z.string().max(80).nullish(),
    tags: z.array(z.string()).nullish(),
    lines: z.array(z.object({ text: z.string(), chords: z.string() }).strict()).min(1),
    sort_order: z.number().int().nullish(),
    is_published: z.boolean().nullish(),
  })
  .strict()

const prayerEntry = z
  .object({
    pilgrimage: slug,
    slug,
    title: name(200),
    category: z.string().max(80).nullish(),
    subtitle: z.string().max(200).nullish(),
    body: z.string().min(1).max(50000),
    sort_order: z.number().int().nullish(),
    is_published: z.boolean().nullish(),
  })
  .strict()

const planDayEntry = z
  .object({
    pilgrimage: slug,
    day_number: z.number().int().positive(),
    date: isoDate,
    title: z.string().max(200).nullish(),
    route: z.string().max(500).nullish(),
    is_published: z.boolean().nullish(),
  })
  .strict()

const eventEntry = z
  .object({
    pilgrimage: slug,
    day_number: z.number().int().positive(),
    slug,
    title: name(200),
    type: z.enum(['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other']),
    starts_at: isoDate,
    ends_at: isoDate.nullish(),
    place_name: z.string().max(200).nullish(),
    address: z.string().max(300).nullish(),
    lat: lat.nullish(),
    lng: lng.nullish(),
    description: optionalText(20000),
    tips: z.array(z.string()).nullish(),
    contact_name: z.string().max(120).nullish(),
    contact_role: z.string().max(120).nullish(),
    contact_phone: z.string().max(40).nullish(),
    sort_order: z.number().int().nullish(),
  })
  .strict()

const mapPointEntry = z
  .object({
    pilgrimage: slug,
    name: name(200),
    description: z.string().max(2000).nullish(),
    lat,
    lng,
    category: z.string().max(80).nullish(),
    distance_km: z.number().nullish(),
    is_published: z.boolean().nullish(),
  })
  .strict()

export const fixtureSchema = z.object({
  pilgrimages: z.array(pilgrimageEntry).min(1),
  groups: z.array(groupEntry),
  participants: z.array(participantEntry),
  songs: z.array(songEntry),
  prayers: z.array(prayerEntry),
  plan_days: z.array(planDayEntry),
  events: z.array(eventEntry),
  map_points: z.array(mapPointEntry),
})

/** Ścieżka `['events', 2, 'slug']` → `events[2].slug`. */
export function formatPath(path) {
  let out = ''
  for (const segment of path) {
    out += typeof segment === 'number' ? `[${segment}]` : out ? `.${segment}` : String(segment)
  }
  return out || '(fikstura)'
}

export function formatZodIssues(error) {
  return error.issues
    .map((issue) => {
      const at = formatPath(issue.path)
      const missing =
        issue.code === 'invalid_type' && (issue.received === 'undefined' || issue.received === undefined)
      return ` - ${at}: ${missing ? 'brak wymaganego pola' : issue.message}`
    })
    .join('\n')
}

/**
 * Waliduje fiksturę. Zwraca sparsowane dane albo rzuca `Error`
 * z listą pól (pierwsza linia + po jednej linii na problem).
 */
export function validateFixture(data) {
  const parsed = fixtureSchema.safeParse(data)
  if (!parsed.success) {
    throw new Error(`fikstura nieprawidłowa:\n${formatZodIssues(parsed.error)}`)
  }
  return parsed.data
}
