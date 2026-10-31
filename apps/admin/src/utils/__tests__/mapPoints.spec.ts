/**
 * Helpery punktów mapy: walidacja, mapowanie, filtr kategorii i wyszukiwanie.
 */
import { describe, expect, it } from 'vitest'
import type { MapPoint } from '@ordynariat/shared'
import {
  MAP_POINT_CATEGORIES,
  filterMapPoints,
  mapPointFormDefaults,
  mapPointToForm,
  parseGoogleCoordinates,
  toMapPointPayload,
  validateMapPointForm,
} from '../mapPoints'

const point = (id: string, name: string, category?: string): MapPoint => ({
  id,
  pilgrimage: 'p1',
  name,
  lat: 52.2,
  lng: 21.0,
  category,
  isPublished: true,
})

describe('validateMapPointForm', () => {
  it('poprawny punkt nie ma błędów', () => {
    expect(
      validateMapPointForm({ ...mapPointFormDefaults(), name: 'Parking', lat: '52.2', lng: '21.0' }),
    ).toEqual({})
  })

  it('wymaga nazwy i liczbowych współrzędnych', () => {
    const errors = validateMapPointForm({ ...mapPointFormDefaults(), name: '', lat: 'x', lng: '' })
    expect(errors.name).toBe('validation.name')
    expect(errors.lat).toBe('validation.lat')
    expect(errors.lng).toBe('validation.lng')
  })

  it('odległość musi być liczbą, gdy podana', () => {
    const errors = validateMapPointForm({
      ...mapPointFormDefaults(),
      name: 'P',
      lat: '52.2',
      lng: '21.0',
      distanceKm: 'daleko',
    })
    expect(errors.distanceKm).toBe('validation.required')
  })
})

describe('toMapPointPayload / mapPointToForm', () => {
  it('mapuje formularz na dane repozytorium', () => {
    const payload = toMapPointPayload(
      {
        ...mapPointFormDefaults(),
        name: ' Nocleg ',
        lat: '52.2',
        lng: '21.0',
        category: 'nocleg',
        distanceKm: '3.5',
      },
      'p1',
    )
    expect(payload).toMatchObject({
      pilgrimage: 'p1',
      name: 'Nocleg',
      lat: 52.2,
      lng: 21.0,
      category: 'nocleg',
      distanceKm: 3.5,
    })
  })

  it('round-trip zachowuje współrzędne', () => {
    const form = mapPointToForm(point('a', 'Sanktuarium', 'sanktuarium'))
    expect(form.lat).toBe('52.2')
    expect(toMapPointPayload(form, 'p1').category).toBe('sanktuarium')
  })
})

describe('filterMapPoints', () => {
  const points = [
    point('a', 'Parking główny', 'parking'),
    point('b', 'Parking zapasowy', 'parking'),
    point('c', 'Sanktuarium', 'sanktuarium'),
  ]

  it('filtr po kategorii', () => {
    expect(filterMapPoints(points, { category: 'parking', search: '' }).map((p) => p.id)).toEqual(['a', 'b'])
  })

  it('wyszukiwanie po nazwie bez względu na wielkość liter', () => {
    expect(filterMapPoints(points, { category: null, search: 'PARKING' })).toHaveLength(2)
    expect(filterMapPoints(points, { category: null, search: 'sanktu' }).map((p) => p.id)).toEqual(['c'])
  })

  it('kategoria i fraza łączą się (AND)', () => {
    expect(filterMapPoints(points, { category: 'parking', search: 'zapasowy' }).map((p) => p.id)).toEqual([
      'b',
    ])
  })

  it('pusty filtr zwraca wszystko', () => {
    expect(filterMapPoints(points, { category: null, search: '  ' })).toHaveLength(3)
  })

  it('lista kategorii zawiera wymagane pozycje', () => {
    for (const expected of ['parking', 'nocleg', 'sanktuarium', 'start', 'inne']) {
      expect(MAP_POINT_CATEGORIES).toContain(expected)
    }
  })
})

describe('parseGoogleCoordinates', () => {
  it('parsuje format kopiowany z Google Maps', () => {
    expect(parseGoogleCoordinates('43.298591, -0.384441')).toEqual({
      lat: 43.298591,
      lng: -0.384441,
    })
  })

  it('parsuje URL Google Maps', () => {
    expect(parseGoogleCoordinates('https://www.google.com/maps/@52.2486,21.0089,15z')).toEqual({
      lat: 52.2486,
      lng: 21.0089,
    })
  })

  it('odrzuca tekst bez współrzędnych i wartości poza zakresem', () => {
    expect(parseGoogleCoordinates('Jasna Góra')).toBeNull()
    expect(parseGoogleCoordinates('120, 20')).toBeNull()
  })
})
