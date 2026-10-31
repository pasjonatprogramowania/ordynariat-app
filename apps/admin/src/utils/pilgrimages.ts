/**
 * Czyste helpery formularza pielgrzymki (panel organizatora).
 * Bez zależności od Vue - testowane w izolacji (Vitest).
 */
import { slugify } from '@ordynariat/shared'
import type { Pilgrimage, PilgrimageStatus } from '@ordynariat/shared'

export const PILGRIMAGE_STATUSES: readonly PilgrimageStatus[] = ['draft', 'published', 'archived']

/** Klucz i18n etykiety statusu (`pilgrimages.statusLabel.*`). */
export const pilgrimageStatusKey = (status: PilgrimageStatus): string => `pilgrimages.statusLabel.${status}`

export interface PilgrimageFormData {
  name: string
  slug: string
  edition: string
  startDate: string
  endDate: string
  status: PilgrimageStatus
  enrollmentOpen: boolean
  capacity: string
  description: string
  contactName: string
  contactPhone: string
  contactEmail: string
  retentionMonths: string
}

/** Pusty formularz - po otwarciu dialogu „Nowa pielgrzymka”. */
export const pilgrimageFormDefaults = (): PilgrimageFormData => ({
  name: '',
  slug: '',
  edition: String(new Date().getFullYear()),
  startDate: '',
  endDate: '',
  status: 'draft',
  enrollmentOpen: false,
  capacity: '',
  description: '',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  retentionMonths: '12',
})

/** Formularz z istniejącej pielgrzymki - do edycji. */
export const pilgrimageToForm = (p: Pilgrimage): PilgrimageFormData => ({
  name: p.name,
  slug: p.slug,
  edition: String(p.edition),
  startDate: p.startDate.slice(0, 10),
  endDate: p.endDate.slice(0, 10),
  status: p.status,
  enrollmentOpen: p.enrollmentOpen,
  capacity: p.capacity !== undefined ? String(p.capacity) : '',
  description: p.description ?? '',
  contactName: p.contactName ?? '',
  contactPhone: p.contactPhone ?? '',
  contactEmail: p.contactEmail ?? '',
  retentionMonths: String(p.retentionMonths),
})

/** Propozycja sluga z nazwy (organizator może poprawić ręcznie). */
export const suggestPilgrimageSlug = (name: string): string => slugify(name)

const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

/**
 * Walidacja formularza. Zwraca mapę pole -> klucz i18n (`validation.*`).
 * Pusty obiekt = formularz poprawny.
 */
export const validatePilgrimageForm = (form: PilgrimageFormData): Record<string, string> => {
  const errors: Record<string, string> = {}
  if (!form.name.trim()) errors.name = 'validation.name'
  if (!form.slug.trim()) errors.slug = 'validation.slug'
  const edition = Number(form.edition)
  if (!form.edition.trim() || !Number.isInteger(edition) || edition < 1) {
    errors.edition = 'validation.edition'
  }
  if (!form.startDate.trim()) errors.startDate = 'validation.startDate'
  if (!form.endDate.trim()) errors.endDate = 'validation.endDate'
  if (form.startDate.trim() && form.endDate.trim() && form.startDate > form.endDate) {
    errors.endDate = 'validation.endDate'
  }
  const retention = Number(form.retentionMonths)
  if (!form.retentionMonths.trim() || !Number.isInteger(retention) || retention < 0) {
    errors.retentionMonths = 'validation.retentionMonths'
  }
  if (form.capacity.trim()) {
    const capacity = Number(form.capacity)
    if (!Number.isInteger(capacity) || capacity < 0) errors.capacity = 'validation.capacity'
  }
  if (form.contactEmail.trim() && !isEmail(form.contactEmail.trim())) {
    errors.contactEmail = 'validation.email'
  }
  return errors
}

const emptyToUndefined = (value: string): string | undefined => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const numberOrUndefined = (value: string): number | undefined => {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** Formularz -> dane dla `repos.pilgrimages.create/update`. */
export const toPilgrimagePayload = (form: PilgrimageFormData): Partial<Pilgrimage> => ({
  name: form.name.trim(),
  slug: slugify(form.slug.trim()) || form.slug.trim(),
  edition: Number(form.edition),
  startDate: form.startDate.trim(),
  endDate: form.endDate.trim(),
  status: form.status,
  enrollmentOpen: form.enrollmentOpen,
  capacity: numberOrUndefined(form.capacity),
  description: emptyToUndefined(form.description),
  contactName: emptyToUndefined(form.contactName),
  contactPhone: emptyToUndefined(form.contactPhone),
  contactEmail: emptyToUndefined(form.contactEmail),
  retentionMonths: Number(form.retentionMonths),
})
