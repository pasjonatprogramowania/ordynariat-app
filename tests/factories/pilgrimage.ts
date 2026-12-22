/**
 * Fabryka pielgrzymek (T-03) — model domenowy z `@ordynariat/shared`.
 *
 * Status istnieje wyłącznie w wariancie ze słownika (`draft`|`published`|`archived`).
 * Daty w przyszłości liczone od stałej bazy `2027-08-15`.
 */
import type { Pilgrimage } from '@ordynariat/shared'
import { createFactory } from './index.js'

const BASE_START_MS = Date.UTC(2027, 7, 15)

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

export const makePilgrimage = createFactory<Pilgrimage>((seq) => {
  const name = `Pielgrzymka Testowa ${seq}`
  return {
    id: `test-pilgrimage-${seq}`,
    name,
    slug: slugify(name),
    edition: 2027,
    startDate: new Date(BASE_START_MS + (seq - 1) * 86400000).toISOString(),
    endDate: new Date(BASE_START_MS + (seq - 1) * 86400000 + 2 * 86400000).toISOString(),
    status: 'published',
    enrollmentOpen: true,
    collectPesel: false,
    chatDisabled: false,
    retentionMonths: 12,
    contactEmail: `organizator${seq}@example.com`,
  }
})
