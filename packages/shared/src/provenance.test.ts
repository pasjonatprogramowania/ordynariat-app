import { describe, expect, it } from 'vitest'
import { canPublishContent } from './provenance.js'
import type { ContentProvenance } from './provenance.js'

const base: ContentProvenance = {
  licenseStatus: 'public_domain',
  sourceName: 'Śpiewnik kościelny 1838',
  sourceUrl: 'https://example.org/zrodlo',
  sourceAccessedAt: '2026-10-25',
  deathDates: '1741–1825',
  verifiedAt: '2026-10-25',
  verifiedBy: 'recenzent',
}

describe('canPublishContent', () => {
  it('przepuszcza kompletną domenę publiczną', () => {
    expect(canPublishContent(base)).toBe(true)
  })

  it('odrzuca unknown i forbidden', () => {
    expect(canPublishContent({ ...base, licenseStatus: 'unknown' })).toBe(false)
    expect(canPublishContent({ ...base, licenseStatus: 'forbidden' })).toBe(false)
  })

  it('odrzuca domenę publiczną bez dat śmierci', () => {
    expect(canPublishContent({ ...base, deathDates: '' })).toBe(false)
  })

  it('odrzuca brak źródła, daty dostępu lub recenzenta', () => {
    expect(canPublishContent({ ...base, sourceUrl: '' })).toBe(false)
    expect(canPublishContent({ ...base, sourceAccessedAt: '' })).toBe(false)
    expect(canPublishContent({ ...base, verifiedBy: '' })).toBe(false)
    expect(canPublishContent({ ...base, verifiedAt: '' })).toBe(false)
  })

  it('dla CC wymaga attribution i license_url', () => {
    const cc: ContentProvenance = { ...base, licenseStatus: 'cc_by' }
    expect(canPublishContent(cc)).toBe(false)
    expect(
      canPublishContent({
        ...cc,
        attribution: 'Autor, CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      }),
    ).toBe(true)
  })

  it('odrzuca brak proweniencji', () => {
    expect(canPublishContent(undefined)).toBe(false)
  })
})
