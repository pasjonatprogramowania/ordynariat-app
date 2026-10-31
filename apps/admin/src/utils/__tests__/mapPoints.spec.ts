/** Testy mapy punktów (E3-10): klastrowanie w siatce i ikony kategorii. */
import { describe, expect, it } from 'vitest'
import { categoryIcon, clusterPoints } from '../mapPoints'

interface Point {
  id: string
  lat: number
  lng: number
}

/** Projekcja zastępcza: 100 px na stopień, oś Y w górę jak w Leaflet. */
const project = (lat: number, lng: number): { x: number; y: number } => ({
  x: lng * 100,
  y: -lat * 100,
})

describe('clusterPoints', () => {
  it('pusta lista daje brak skupisk', () => {
    expect(clusterPoints([], project, 44)).toEqual([])
  })

  it('samotny punkt zachowuje wspolrzedne', () => {
    const point: Point = { id: 'a', lat: 52.23, lng: 21.01 }
    expect(clusterPoints([point], project, 44)).toEqual([{ lat: 52.23, lng: 21.01, points: [point] }])
  })

  it('punkty blizej niz siatka trafiaja do jednego skupiska', () => {
    const first: Point = { id: 'a', lat: 0, lng: 0 }
    const second: Point = { id: 'b', lat: 0, lng: 0.2 }
    const clusters = clusterPoints([first, second], project, 44)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]?.points).toHaveLength(2)
    expect(clusters[0]?.lng).toBeCloseTo(0.1)
  })

  it('punkty w roznych komorkach siatki zostaja osobno', () => {
    const first: Point = { id: 'a', lat: 0, lng: 0 }
    const second: Point = { id: 'b', lat: 0, lng: 0.5 }
    expect(clusterPoints([first, second], project, 44)).toHaveLength(2)
  })

  it('granica komorki rozdziela punkty', () => {
    const before: Point = { id: 'a', lat: 0, lng: 0.43 }
    const after: Point = { id: 'b', lat: 0, lng: 0.45 }
    expect(clusterPoints([before, after], project, 44)).toHaveLength(2)
  })

  it('skupisko nie gubi punktow', () => {
    const points: Point[] = [
      { id: 'a', lat: 0, lng: 0 },
      { id: 'b', lat: 0, lng: 0.1 },
      { id: 'c', lat: 0, lng: 0.2 },
    ]
    expect(clusterPoints(points, project, 44)[0]?.points).toHaveLength(3)
  })
})

describe('categoryIcon', () => {
  it.each([
    ['parking', 'mdi-parking'],
    ['sklepy', 'mdi-cart-outline'],
    ['restauracja', 'mdi-silverware-fork-knife'],
    ['punkty', 'mdi-flag-outline'],
    ['atrakcje', 'mdi-camera-outline'],
    ['nocleg', 'mdi-bed-outline'],
    ['sanktuarium', 'mdi-church'],
    ['miasto', 'mdi-city-variant-outline'],
    ['start', 'mdi-play-circle-outline'],
    ['inne', 'mdi-map-marker'],
  ])('kategoria %s ma ikone %s', (category, icon) => {
    expect(categoryIcon(category)).toBe(icon)
  })

  it.each([
    ['stop', 'mdi-flag-outline'],
    ['water', 'mdi-water-outline'],
    ['attraction', 'mdi-camera-outline'],
    ['other', 'mdi-map-marker'],
  ])('stara kategoria %s ma ikone %s', (category, icon) => {
    expect(categoryIcon(category)).toBe(icon)
  })

  it('nieznana kategoria dostaje domyslna pinezke', () => {
    expect(categoryIcon(undefined)).toBe('mdi-map-marker')
    expect(categoryIcon('cokolwiek')).toBe('mdi-map-marker')
  })
})
