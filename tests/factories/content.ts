/**
 * Fabryki treści: pieśni, modlitwy, dni planu, wydarzenia, punkty mapy (T-03).
 *
 * Akordy wyłącznie ze słownika `CHORD_DICTIONARY` — fabryka nie może
 * produkować danych, które nie przechodzą walidacji z E3-08.
 */
import type { MapPoint, PilgrimageEvent, PlanDay, Prayer, Song } from '@ordynariat/shared'
import { createFactory } from './index.js'

const BASE_MS = Date.UTC(2027, 7, 15)

const isoHours = (plusHours: number): string => new Date(BASE_MS + plusHours * 3600000).toISOString()

const EVENT_TYPES = ['mass', 'meal', 'prayer', 'transport', 'rest', 'other'] as const

export const makeSong = createFactory<Song>((seq) => ({
  id: `test-song-${seq}`,
  pilgrimage: 'test-pilgrimage-1',
  slug: `piesn-testowa-${seq}`,
  title: `Pieśń Testowa ${seq}`,
  lines: [
    { text: `Zwrotka testowa ${seq}`, chords: 'D G' },
    { text: `Refren testowy ${seq}`, chords: 'A D' },
  ],
  sortOrder: seq,
  isPublished: true,
}))

export const makePrayer = createFactory<Prayer>((seq) => ({
  id: `test-prayer-${seq}`,
  pilgrimage: 'test-pilgrimage-1',
  slug: `modlitwa-testowa-${seq}`,
  title: `Modlitwa Testowa ${seq}`,
  body: `Treść modlitwy testowej ${seq}.`,
  sortOrder: seq,
  isPublished: true,
}))

export const makeDay = createFactory<PlanDay>((seq) => ({
  id: `test-day-${seq}`,
  pilgrimage: 'test-pilgrimage-1',
  date: new Date(BASE_MS + (seq - 1) * 86400000).toISOString(),
  dayNumber: seq,
  title: `Dzień ${seq}`,
  isPublished: true,
}))

export const makeEvent = createFactory<PilgrimageEvent>((seq) => ({
  id: `test-event-${seq}`,
  pilgrimage: 'test-pilgrimage-1',
  day: `test-day-${((seq - 1) % 2) + 1}`,
  slug: `wydarzenie-testowe-${seq}`,
  title: `Wydarzenie Testowe ${seq}`,
  type: EVENT_TYPES[seq % EVENT_TYPES.length] ?? 'other',
  startsAt: isoHours(seq),
  sortOrder: seq,
}))

export const makeMapPoint = createFactory<MapPoint>((seq) => ({
  id: `test-mappoint-${seq}`,
  pilgrimage: 'test-pilgrimage-1',
  name: `Punkt Testowy ${seq}`,
  lat: 52.2 + seq * 0.001,
  lng: 21.0 + seq * 0.001,
  isPublished: true,
}))
