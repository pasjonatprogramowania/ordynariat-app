/**
 * Proweniencja treści (ADR-0018).
 *
 * Jedno miejsce definiuje statusy licencji i regułę publikacji. Tej samej reguły
 * używają panel organizatora, walidator `content:validate` i import. Baza ma
 * własną kopię reguły w access rules - to celowe, bo API można wywołać z
 * pominięciem aplikacji.
 */

export const LICENSE_STATUSES = [
  'public_domain',
  'cc_by',
  'cc_by_sa',
  'cc_by_nd',
  'permission',
  'licensed',
  'unknown',
  'forbidden',
] as const

export type LicenseStatus = (typeof LICENSE_STATUSES)[number]

export const PUBLISHABLE_LICENSE_STATUSES: readonly LicenseStatus[] = [
  'public_domain',
  'cc_by',
  'cc_by_sa',
  'cc_by_nd',
  'permission',
  'licensed',
]

/** Pola proweniencji wspólne dla pieśni i modlitw. */
export interface ContentProvenance {
  authorText?: string
  authorMusic?: string
  translator?: string
  arrangement?: string
  /** Daty śmierci wszystkich chronionych elementów albo `autor nieznany; wyd. <rok>`. */
  deathDates?: string
  sourceName?: string
  sourceUrl?: string
  sourcePage?: string
  sourceAccessedAt?: string
  secondSourceName?: string
  secondSourceUrl?: string
  licenseStatus: LicenseStatus
  licenseCode?: string
  licenseUrl?: string
  attribution?: string
  verifiedAt?: string
  verifiedBy?: string
  verificationNote?: string
}

const hasText = (value: string | undefined): boolean => Boolean(value && value.trim().length > 0)

const isHttpUrl = (value: string | undefined): boolean => {
  if (!hasText(value)) return false
  try {
    const url = new URL(value as string)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const isCc = (status: LicenseStatus): boolean =>
  status === 'cc_by' || status === 'cc_by_sa' || status === 'cc_by_nd'

/**
 * Czy rekord spełnia warunki publikacji z ADR-0018.
 * Nie sprawdza `is_published` - to robi wywołujący.
 */
export const canPublishContent = (provenance: ContentProvenance | undefined): boolean => {
  if (!provenance) return false
  if (!PUBLISHABLE_LICENSE_STATUSES.includes(provenance.licenseStatus)) return false
  if (!hasText(provenance.sourceName)) return false
  if (!isHttpUrl(provenance.sourceUrl)) return false
  if (!hasText(provenance.sourceAccessedAt)) return false
  if (!hasText(provenance.verifiedAt) || !hasText(provenance.verifiedBy)) return false
  if (provenance.licenseStatus === 'public_domain' && !hasText(provenance.deathDates)) return false
  if (isCc(provenance.licenseStatus) && !isHttpUrl(provenance.licenseUrl)) return false
  if (isCc(provenance.licenseStatus) && !hasText(provenance.attribution)) return false
  return true
}
