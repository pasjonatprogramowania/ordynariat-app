// ADR-0068: walidacja formularza i mapowanie linków do dysku. Te same reguły co API
// (`drive_links.url` tylko http(s), `description` do 300 znaków).
import { describe, expect, it } from 'vitest'
import { driveLinkFormSchema } from './validation.js'
import { toDriveLink, toRawDriveLink } from './mappers/index.js'

const base = {
  pilgrimage: 'pg_1',
  description: 'Nuty grupy A',
  url: 'https://drive.google.com/drive/folders/abc',
  groups: [] as string[],
}

describe('driveLinkFormSchema', () => {
  it('przyjmuje link https i http oraz pusty zbiór grup (cała pielgrzymka)', () => {
    expect(driveLinkFormSchema.safeParse(base).success).toBe(true)
    expect(driveLinkFormSchema.safeParse({ ...base, url: 'http://example.com/x' }).success).toBe(true)
    expect(driveLinkFormSchema.safeParse({ ...base, url: 'HTTPS://onedrive.live.com/x' }).success).toBe(true)
  })

  it.each([
    ['javascript:alert(1)'],
    ['data:text/html,hi'],
    ['ftp://example.com/plik'],
    ['drive.google.com/x'],
    [''],
    ['https://'],
  ])('odrzuca adres %s', (url) => {
    expect(driveLinkFormSchema.safeParse({ ...base, url }).success).toBe(false)
  })

  it('wymaga opisu i ogranicza go do 300 znaków', () => {
    expect(driveLinkFormSchema.safeParse({ ...base, description: '   ' }).success).toBe(false)
    expect(driveLinkFormSchema.safeParse({ ...base, description: 'a'.repeat(300) }).success).toBe(true)
    expect(driveLinkFormSchema.safeParse({ ...base, description: 'a'.repeat(301) }).success).toBe(false)
  })

  it('wymaga pielgrzymki', () => {
    expect(driveLinkFormSchema.safeParse({ ...base, pilgrimage: '' }).success).toBe(false)
  })

  it('komunikaty błędów mówią o limicie 300 znaków i adresie linku, nie o źródle', () => {
    const badDescription = driveLinkFormSchema.safeParse({ ...base, description: '' })
    expect(badDescription.success).toBe(false)
    if (!badDescription.success) {
      expect(badDescription.error.issues.map((issue) => issue.message)).toContain(
        'driveLinks.descriptionError',
      )
    }
    const badUrl = driveLinkFormSchema.safeParse({ ...base, url: 'ftp://example.com/x' })
    expect(badUrl.success).toBe(false)
    if (!badUrl.success) {
      expect(badUrl.error.issues.map((issue) => issue.message)).toContain('driveLinks.urlError')
    }
  })
})

describe('toDriveLink / toRawDriveLink', () => {
  const record = {
    id: 'dl_1',
    pilgrimage: 'pg_1',
    description: 'Zdjęcia',
    url: 'https://drive.google.com/x',
    groups: ['g_a', 'g_b'],
    sort_order: 3,
    created: '2026-12-05 10:00:00.000Z',
    updated: '2026-12-05 11:00:00.000Z',
  }

  it('mapuje rekord na model; brak grup w rekordzie to lista pusta (cała pielgrzymka)', () => {
    const mapped = toDriveLink(record)
    expect(mapped.ok).toBe(true)
    if (!mapped.ok) return
    expect(mapped.data).toMatchObject({
      id: 'dl_1',
      description: 'Zdjęcia',
      groups: ['g_a', 'g_b'],
      sortOrder: 3,
    })
    const general = toDriveLink({ ...record, groups: null })
    expect(general.ok && general.data.groups).toEqual([])
  })

  it('odrzuca rekord bez wymaganych pól', () => {
    expect(toDriveLink({ id: 'x' }).ok).toBe(false)
  })

  it('zachowuje pustą listę grup przy zapisie (zmiana na „wszyscy” musi się utrwalić)', () => {
    expect(toRawDriveLink({ groups: [] })).toEqual({ groups: [] })
    expect(toRawDriveLink({ groups: ['g_a'], description: 'x' })).toEqual({
      groups: ['g_a'],
      description: 'x',
    })
  })
})
