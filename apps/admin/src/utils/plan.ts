/**
 * Czyste helpery widoku planu (dni + wydarzenia) - bez Vue, testowane w izolacji.
 */
import type {
  EventFormInput,
  EventType,
  PilgrimageEvent,
  PlanDay,
  PlanDayFormInput,
} from '@ordynariat/shared'
import { slugify } from '@ordynariat/shared'

export const EVENT_TYPES: readonly EventType[] = [
  'departure',
  'mass',
  'meal',
  'rest',
  'prayer',
  'transport',
  'other',
]

/** Klucz i18n etykiety typu wydarzenia (`plan.eventType.*`). */
export const eventTypeKey = (type: EventType): string => `plan.eventType.${type}`

export interface PlanDayFormData {
  dayNumber: string
  date: string
  title: string
  route: string
  isPublished: boolean
}

export const planDayFormDefaults = (nextDayNumber: number): PlanDayFormData => ({
  dayNumber: String(nextDayNumber),
  date: '',
  title: '',
  route: '',
  isPublished: true,
})

export const planDayToForm = (day: PlanDay): PlanDayFormData => ({
  dayNumber: String(day.dayNumber),
  date: day.date.slice(0, 10),
  title: day.title ?? '',
  route: day.route ?? '',
  isPublished: day.isPublished,
})

/** Walidacja dnia planu - mapa pole -> klucz i18n. Pusto = poprawny. */
export const validatePlanDayForm = (form: PlanDayFormData): Record<string, string> => {
  const errors: Record<string, string> = {}
  const dayNumber = Number(form.dayNumber)
  if (!form.dayNumber.trim() || !Number.isInteger(dayNumber) || dayNumber < 1) {
    errors.dayNumber = 'validation.dayNumber'
  }
  if (!form.date.trim()) errors.date = 'validation.date'
  return errors
}

const emptyToUndefined = (value: string): string | undefined => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Formularz -> dane dla `repos.planDays.create/update`. */
export const toPlanDayPayload = (form: PlanDayFormData, pilgrimageId: string): PlanDayFormInput => ({
  pilgrimage: pilgrimageId,
  dayNumber: Number(form.dayNumber),
  date: form.date.trim(),
  title: emptyToUndefined(form.title),
  route: emptyToUndefined(form.route),
  isPublished: form.isPublished,
})

export interface PlanEventFormData {
  dayId: string
  title: string
  slug: string
  slugTouched: boolean
  type: EventType
  startsAt: string
  endsAt: string
  placeName: string
  address: string
  lat: string
  lng: string
  description: string
  sortOrder: string
}

export const planEventFormDefaults = (dayId: string): PlanEventFormData => ({
  dayId,
  title: '',
  slug: '',
  slugTouched: false,
  type: 'other',
  startsAt: '',
  endsAt: '',
  placeName: '',
  address: '',
  lat: '',
  lng: '',
  description: '',
  sortOrder: '',
})

/** Propozycja sluga z tytułu (organizator może poprawić ręcznie). */
export const suggestEventSlug = (title: string): string => slugify(title)

/** Tytuł zmieniony, a slug nietknięty - podpowiedz slug na nowo. */
export const syncEventSlug = (form: PlanEventFormData, title: string): PlanEventFormData =>
  form.slugTouched ? { ...form, title } : { ...form, title, slug: suggestEventSlug(title) }

export const planEventToForm = (event: PilgrimageEvent): PlanEventFormData => ({
  dayId: event.day,
  title: event.title,
  slug: event.slug,
  slugTouched: true,
  type: event.type,
  startsAt: event.startsAt,
  endsAt: event.endsAt ?? '',
  placeName: event.placeName ?? '',
  address: event.address ?? '',
  lat: event.lat !== undefined ? String(event.lat) : '',
  lng: event.lng !== undefined ? String(event.lng) : '',
  description: event.description ?? '',
  sortOrder: event.sortOrder !== undefined ? String(event.sortOrder) : '',
})

const isFiniteNumber = (value: string): boolean => value.trim() !== '' && Number.isFinite(Number(value))

/** Walidacja wydarzenia - mapa pole -> klucz i18n. Pusto = poprawne. */
export const validatePlanEventForm = (form: PlanEventFormData): Record<string, string> => {
  const errors: Record<string, string> = {}
  if (!form.title.trim()) errors.title = 'validation.title'
  if (!form.slug.trim()) errors.slug = 'validation.slug'
  if (!form.startsAt.trim()) errors.startsAt = 'validation.startAt'
  if (form.lat.trim() && !isFiniteNumber(form.lat)) errors.lat = 'validation.lat'
  if (form.lng.trim() && !isFiniteNumber(form.lng)) errors.lng = 'validation.lng'
  // Jedna współrzędna bez drugiej nie ma sensu na mapie.
  if (form.lat.trim() && !form.lng.trim()) errors.lng = 'validation.lng'
  if (form.lng.trim() && !form.lat.trim()) errors.lat = 'validation.lat'
  if (form.sortOrder.trim() && !Number.isInteger(Number(form.sortOrder))) {
    errors.sortOrder = 'validation.required'
  }
  return errors
}

/** Formularz -> dane dla `repos.events.create/update`. */
export const toPlanEventPayload = (form: PlanEventFormData, pilgrimageId: string): EventFormInput => ({
  pilgrimage: pilgrimageId,
  day: form.dayId,
  slug: slugify(form.slug.trim()) || form.slug.trim(),
  title: form.title.trim(),
  type: form.type,
  startsAt: form.startsAt.trim(),
  endsAt: emptyToUndefined(form.endsAt),
  placeName: emptyToUndefined(form.placeName),
  address: emptyToUndefined(form.address),
  lat: form.lat.trim() ? Number(form.lat) : undefined,
  lng: form.lng.trim() ? Number(form.lng) : undefined,
  description: emptyToUndefined(form.description),
  sortOrder: form.sortOrder.trim() ? Number(form.sortOrder) : undefined,
})

/** Dni rosnąco po numerze dnia. */
export const sortPlanDays = (days: readonly PlanDay[]): PlanDay[] =>
  [...days].sort((a, b) => a.dayNumber - b.dayNumber)

/** Wydarzenia rosnąco: najpierw `sortOrder`, potem godzina startu. */
export const sortPlanEvents = (events: readonly PilgrimageEvent[]): PilgrimageEvent[] =>
  [...events].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.startsAt.localeCompare(b.startsAt))

/** Wydarzenia pogrupowane po dniu (`day` = id dnia). */
export const groupEventsByDay = (events: readonly PilgrimageEvent[]): Record<string, PilgrimageEvent[]> => {
  const grouped: Record<string, PilgrimageEvent[]> = {}
  for (const event of sortPlanEvents(events)) {
    ;(grouped[event.day] ??= []).push(event)
  }
  return grouped
}
