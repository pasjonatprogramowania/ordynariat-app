/**
 * Zdjęcie wydarzenia planu (ADR-0100): mapowanie pola `image` w obie strony.
 * Puste `image: ''` ma przejść do payloadu (czyści plik), a brak wartości
 * ma być pominięty (zwykły update nie kasuje istniejącego zdjęcia).
 */
import { describe, expect, it } from 'vitest'
import { toEvent, toRawEvent } from '../mappers/index.js'

const record = {
  id: 'evt1',
  pilgrimage: 'pil1',
  day: 'day1',
  slug: 'msza-poranna',
  title: 'Msza poranna',
  type: 'mass',
  starts_at: '2026-08-01T06:00:00.000Z',
}

describe('events.image (ADR-0100)', () => {
  it('mapuje nazwę pliku z rekordu na model', () => {
    const result = toEvent({ ...record, image: 'zdjecie.webp' })
    expect(result.ok && result.data.image).toBe('zdjecie.webp')
  })

  it('brak pliku w rekordzie daje undefined', () => {
    const result = toEvent({ ...record, image: '' })
    expect(result.ok && result.data.image).toBeUndefined()
  })

  it('wysyła nazwę pliku, gdy jest ustawiona', () => {
    expect(toRawEvent({ image: 'zdjecie.webp' }).image).toBe('zdjecie.webp')
  })

  it('pomija pole, gdy brak wartości - update nie kasuje zdjęcia', () => {
    expect('image' in toRawEvent({ title: 'Bez zdjęcia' })).toBe(false)
  })

  it('przepuszcza puste pole - jawne wyczyszczenie zdjęcia', () => {
    expect(toRawEvent({ image: '' }).image).toBe('')
  })
})
