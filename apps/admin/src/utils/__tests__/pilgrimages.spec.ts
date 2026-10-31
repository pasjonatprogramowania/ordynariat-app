/**
 * Helpery formularza pielgrzymki: slug, mapowanie, walidacja.
 */
import { describe, expect, it } from 'vitest'
import {
  pilgrimageFormDefaults,
  pilgrimageToForm,
  suggestPilgrimageSlug,
  toPilgrimagePayload,
  validatePilgrimageForm,
} from '../pilgrimages'

const validForm = () => ({
  ...pilgrimageFormDefaults(),
  name: 'Pielgrzymka Warszawska',
  slug: 'pielgrzymka-warszawska',
  edition: '2026',
  startDate: '2026-08-06',
  endDate: '2026-08-14',
  retentionMonths: '12',
})

describe('suggestPilgrimageSlug', () => {
  it('zamienia polskie znaki na slug', () => {
    expect(suggestPilgrimageSlug('Pielgrzymka Żołnierska Łódź')).toBe('pielgrzymka-zolnierska-lodz')
  })

  it('pusty tytuł to pusty slug', () => {
    expect(suggestPilgrimageSlug('')).toBe('')
  })
})

describe('validatePilgrimageForm', () => {
  it('poprawny formularz nie ma błędów', () => {
    expect(validatePilgrimageForm(validForm())).toEqual({})
  })

  it('wymaga nazwy, sluga i dat', () => {
    const errors = validatePilgrimageForm({
      ...validForm(),
      name: '  ',
      slug: '',
      startDate: '',
      endDate: '',
    })
    expect(errors.name).toBe('validation.name')
    expect(errors.slug).toBe('validation.slug')
    expect(errors.startDate).toBe('validation.startDate')
    expect(errors.endDate).toBe('validation.endDate')
  })

  it('koniec przed początkiem to błąd daty zakończenia', () => {
    const errors = validatePilgrimageForm({ ...validForm(), startDate: '2026-08-14', endDate: '2026-08-06' })
    expect(errors.endDate).toBe('validation.endDate')
  })

  it('edycja i retencja muszą być liczbami całkowitymi', () => {
    const errors = validatePilgrimageForm({ ...validForm(), edition: 'x', retentionMonths: '-1' })
    expect(errors.edition).toBe('validation.edition')
    expect(errors.retentionMonths).toBe('validation.retentionMonths')
  })

  it('błędny e-mail kontaktowy jest odrzucany, pusty jest dozwolony', () => {
    expect(validatePilgrimageForm({ ...validForm(), contactEmail: 'nie-adres' }).contactEmail).toBe(
      'validation.email',
    )
    expect(validatePilgrimageForm({ ...validForm(), contactEmail: '' })).toEqual({})
  })
})

describe('toPilgrimagePayload', () => {
  it('mapuje formularz na dane repozytorium, puste teksty pomija', () => {
    const payload = toPilgrimagePayload(validForm())
    expect(payload).toMatchObject({
      name: 'Pielgrzymka Warszawska',
      slug: 'pielgrzymka-warszawska',
      edition: 2026,
      retentionMonths: 12,
      capacity: undefined,
      description: undefined,
    })
  })

  it('round-trip: model -> formularz -> payload zachowuje pola', () => {
    const form = pilgrimageToForm({
      id: 'p1',
      name: 'N',
      slug: 'n',
      edition: 33,
      startDate: '2026-08-06T00:00:00',
      endDate: '2026-08-07T00:00:00',
      status: 'published',
      enrollmentOpen: true,
      retentionMonths: 6,
      collectPesel: false,
    })
    expect(form.startDate).toBe('2026-08-06')
    expect(toPilgrimagePayload({ ...form, name: 'N2' }).name).toBe('N2')
  })
})
