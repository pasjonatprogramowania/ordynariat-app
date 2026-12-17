import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MapPoint, PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import {
  devicePosition,
  distanceMeters,
  findNearbyPointsTool,
  nearbyPoints,
  openPagePath,
  openPageTool,
  todayPlan,
} from './localTools'

const here = { lat: 50.0647, lng: 19.945 }

const point = (over: Partial<MapPoint> = {}): MapPoint => ({
  id: 'p',
  pilgrimage: 'pg',
  name: 'Punkt',
  lat: here.lat,
  lng: here.lng,
  isPublished: true,
  ...over,
})

describe('najbliższe punkty (ADR-0077 pkt 1)', () => {
  it('liczy odległość w metrach po wielkim kole', () => {
    expect(distanceMeters(here, here)).toBe(0)
    const east = { lat: here.lat, lng: here.lng + 0.01 }
    expect(distanceMeters(here, east)).toBeGreaterThan(700)
    expect(distanceMeters(here, east)).toBeLessThan(730)
  })

  it('sortuje po odległości, zaokrągla do 10 m i zwraca nazwę, kategorię i odległość', () => {
    const near = point({ name: 'Toaleta przy wejściu', category: 'toaleta', lng: here.lng + 0.001 })
    const far = point({ name: 'Sklep', category: 'sklepy', lng: here.lng + 0.01 })
    expect(nearbyPoints([far, near], here, {})).toEqual({
      points: [
        { name: 'Toaleta przy wejściu', category: 'toaleta', distanceM: 70 },
        { name: 'Sklep', category: 'sklepy', distanceM: 710 },
      ],
    })
  })

  it('filtruje kategorię bez względu na wielkość liter i pomija niepublikowane punkty', () => {
    const points = [
      point({ name: 'WC', category: 'Toaleta' }),
      point({ name: 'Ukryty', category: 'toaleta', isPublished: false }),
      point({ name: 'Sklep', category: 'sklepy' }),
    ]
    expect(nearbyPoints(points, here, { category: ' toaleta ' })).toEqual({
      points: [{ name: 'WC', category: 'Toaleta', distanceM: 0 }],
    })
  })

  it('domyślnie zwraca 5 punktów, a limit przycina do zakresu 1–10', () => {
    const points = Array.from({ length: 12 }, (_, i) =>
      point({ id: `p${i}`, name: `P${i}`, lng: here.lng + i * 0.001 }),
    )
    // Brak `points` oznacza błąd wyniku: sentinel -1 sprawi, że asercja zawiedzie czytelnie.
    const found = (args: { limit?: number }): number => {
      const out = nearbyPoints(points, here, args)
      return 'points' in out ? out.points.length : -1
    }
    expect(found({})).toBe(5)
    expect(found({ limit: 50 })).toBe(10)
    expect(found({ limit: 0 })).toBe(1)
  })

  it('bez zgody albo bez pozycji zwraca czytelny błąd, nie listę', () => {
    expect(nearbyPoints([point()], 'denied', {})).toEqual({ error: 'Brak zgody na lokalizację.' })
    expect(nearbyPoints([point()], 'unavailable', {})).toEqual({ error: 'Nie udało się ustalić pozycji.' })
  })

  it('pusta mapa to komunikat, a brak dopasowania kategorii to pusta lista', () => {
    expect(nearbyPoints([], here, {})).toEqual({ error: 'Brak punktów na mapie.' })
    expect(nearbyPoints([point({ category: 'sklepy' })], here, { category: 'toaleta' })).toEqual({
      points: [],
    })
  })

  it('model nie dostaje współrzędnych w wyniku, a narzędzie przyjmuje tylko kategorię i limit', () => {
    const result = nearbyPoints([point({ name: 'WC' })], here, {})
    expect(JSON.stringify(result)).not.toMatch(/"(lat|lng)"/)
    expect(findNearbyPointsTool.parameters).toHaveProperty('properties', {
      category: expect.anything(),
      limit: expect.anything(),
    })
  })
})

describe('dzień planu na dziś (ADR-0077 pkt 1)', () => {
  const now = new Date(2026, 11, 8, 10, 0)
  const day = (over: Partial<PlanDay> = {}): PlanDay => ({
    id: 'd2',
    pilgrimage: 'pg',
    date: '2026-12-08 00:00:00.000Z',
    dayNumber: 2,
    title: 'Dzień drugi',
    isPublished: true,
    groups: [],
    ...over,
  })
  const event = (startsAt: Date, over: Partial<PilgrimageEvent> = {}): PilgrimageEvent => ({
    id: `e${startsAt.getHours()}`,
    pilgrimage: 'pg',
    day: 'd2',
    slug: 's',
    title: 'Wydarzenie',
    type: 'mass',
    startsAt: startsAt.toISOString(),
    ...over,
  })

  it('zwraca dzisiejszy dzień i najbliższe wydarzenie od teraz', () => {
    const events = [
      event(new Date(2026, 11, 8, 9, 30), { title: 'Poranna modlitwa' }),
      event(new Date(2026, 11, 8, 12, 0), { title: 'Droga krzyżowa', placeName: 'Kaplica' }),
      event(new Date(2026, 11, 8, 15, 0), { title: 'Nocleg' }),
    ]
    expect(todayPlan([day()], events, now)).toEqual({
      day: { title: 'Dzień drugi', dayNumber: 2 },
      nextEvent: { title: 'Droga krzyżowa', time: '12:00', place: 'Kaplica' },
    })
  })

  it('wydarzenie dokładnie o tej porze jest jeszcze najbliższe', () => {
    expect(todayPlan([day()], [event(now, { title: 'Msza' })], now)).toMatchObject({
      nextEvent: { title: 'Msza', time: '10:00' },
    })
  })

  it('bez nadchodzących wydarzeń dzień zostaje, a nextEvent jest pusty', () => {
    expect(todayPlan([day()], [event(new Date(2026, 11, 8, 9, 0))], now)).toEqual({
      day: { title: 'Dzień drugi', dayNumber: 2 },
      nextEvent: null,
    })
  })

  it('zwraca opis trasy zapisany w dniu planu, bez wywoływania usługi routingu', () => {
    expect(todayPlan([day({ route: 'Sanktuarium — Las — Nocleg' })], [], now)).toEqual({
      day: { title: 'Dzień drugi', dayNumber: 2, route: 'Sanktuarium — Las — Nocleg' },
      nextEvent: null,
    })
  })

  it('brak dnia na dziś albo niepublikowany dzień zwraca komunikat', () => {
    expect(todayPlan([day({ date: '2026-12-09 00:00:00.000Z' })], [], now)).toEqual({
      error: 'Na dziś nie ma dnia w planie.',
    })
    expect(todayPlan([day({ isPublished: false })], [], now)).toEqual({
      error: 'Na dziś nie ma dnia w planie.',
    })
  })
})

describe('otwieranie stron (ADR-0077 pkt 1)', () => {
  it('zwraca ścieżkę tylko z zamkniętej listy stron', () => {
    expect(openPagePath('mapa')).toEqual({ path: '/mapa' })
    expect(openPagePath('plan')).toEqual({ path: '/plan' })
    expect(openPagePath('constructor')).toEqual({ error: 'Nieznana strona.' })
    expect(openPagePath('../ustawienia')).toEqual({ error: 'Nieznana strona.' })
  })

  it('narzędzie otwórz stronę przyjmuje tylko nazwę z listy', async () => {
    const context = { toolCallId: 'call-1', signal: new AbortController().signal }
    expect(await openPageTool.execute?.({ page: 'mapa' }, context)).toEqual({ path: '/mapa' })
    expect(await openPageTool.execute?.({ page: 'constructor' }, context)).toEqual({
      error: 'Nieznana strona.',
    })
  })
})

describe('pozycja urządzenia (ADR-0077 pkt 2)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('odmowa zgody daje „denied”, a udana pozycja zostaje w pamięci na 2 minuty', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 10, 0))
    let calls = 0
    let granted = false
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
          calls += 1
          if (granted) ok({ coords: { latitude: 50.1, longitude: 19.9 } } as GeolocationPosition)
          else fail({ code: 1 } as GeolocationPositionError)
        },
      },
    })
    expect(await devicePosition()).toBe('denied')
    granted = true
    expect(await devicePosition()).toEqual({ lat: 50.1, lng: 19.9 })
    expect(await devicePosition()).toEqual({ lat: 50.1, lng: 19.9 })
    expect(calls).toBe(2)
    vi.setSystemTime(new Date(2026, 11, 8, 10, 3))
    granted = false
    expect(await devicePosition()).toBe('denied')
  })

  it('timeout, brak sygnału i brak API to „unavailable”, nie odmowa', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 8, 11, 0))
    for (const code of [2, 3]) {
      vi.stubGlobal('navigator', {
        geolocation: {
          getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
            fail({ code } as GeolocationPositionError),
        },
      })
      expect(await devicePosition()).toBe('unavailable')
    }
    vi.stubGlobal('navigator', {})
    expect(await devicePosition()).toBe('unavailable')
  })
})
