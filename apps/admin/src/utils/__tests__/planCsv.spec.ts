import { describe, expect, it } from 'vitest'
import type { Group, PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import {
  PLAN_CSV_COLUMNS,
  exportPlanCsv,
  formatTimeHm,
  parsePlanCsv,
  resolveGroupNames,
} from '@/utils/planCsv'

const groups: Group[] = [
  { id: 'g-a', pilgrimage: 'pil-1', name: 'Grupa A' },
  { id: 'g-b', pilgrimage: 'pil-1', name: 'Grupa B' },
]

const days: PlanDay[] = [
  {
    id: 'day-1',
    pilgrimage: 'pil-1',
    date: '2026-08-01 00:00:00.000Z',
    dayNumber: 1,
    title: 'Dzień pierwszy',
    isPublished: true,
    groups: ['g-a'],
  },
  {
    id: 'day-2',
    pilgrimage: 'pil-1',
    date: '2026-08-02 00:00:00.000Z',
    dayNumber: 2,
    title: 'Dzień drugi',
    isPublished: false,
    groups: [],
  },
]

const events: PilgrimageEvent[] = [
  {
    id: 'ev-1',
    pilgrimage: 'pil-1',
    day: 'day-1',
    slug: 'msza-poranna',
    title: 'Msza poranna',
    type: 'mass',
    startsAt: '2026-08-01T07:00:00.000Z',
    placeName: 'Sanktuarium',
  },
  {
    id: 'ev-2',
    pilgrimage: 'pil-1',
    day: 'day-1',
    slug: 'sniadanie',
    title: 'Śniadanie',
    type: 'meal',
    startsAt: '2026-08-01T08:30:00.000Z',
    endsAt: '2026-08-01T09:00:00.000Z',
    description: 'Bufet',
    groups: ['g-b'],
  },
  {
    id: 'ev-3',
    pilgrimage: 'pil-1',
    day: 'day-2',
    slug: 'modlitwa',
    title: 'Modlitwa',
    type: 'prayer',
    startsAt: '2026-08-02 10:00:00.000Z',
    address: 'ul. Przykładowa 1',
  },
]

const HEADER =
  'Dzień;Data;Tytuł dnia;Grupy dnia;Godzina od;Godzina do;Wydarzenie;Miejsce;Adres;Opis;Grupy wydarzenia'

describe('planCsv (issue #582)', () => {
  it('nagłówki CSV są ludzkie - bez ID, slugów, kolorów i pól technicznych', () => {
    const labels = PLAN_CSV_COLUMNS.map((column) => column.label).join(' ')
    expect(labels).not.toMatch(/\b(id|uuid|slug|kolor|color|hash|created|updated|sort)\b/i)
    expect(PLAN_CSV_COLUMNS.map((column) => column.key)).toEqual([
      'dayNumber',
      'date',
      'dayTitle',
      'dayGroups',
      'startTime',
      'endTime',
      'eventTitle',
      'placeName',
      'address',
      'description',
      'eventGroups',
    ])
  })

  it('formatuje godzinę z daty ISO i PocketBase', () => {
    expect(formatTimeHm('2026-08-01T07:05:00.000Z')).toBe('07:05')
    expect(formatTimeHm('2026-08-01 07:05:00.000Z')).toBe('07:05')
    expect(formatTimeHm('')).toBe('')
    expect(formatTimeHm('brak daty')).toBe('')
  })

  it('eksport → import zwraca te same dane (round-trip)', () => {
    const parsed = parsePlanCsv(exportPlanCsv(days, events, groups), groups)
    expect(parsed.every((entry) => entry.error === null)).toBe(true)
    expect(parsed.map((entry) => entry.row)).toEqual([
      {
        dayNumber: 1,
        date: '2026-08-01',
        dayTitle: 'Dzień pierwszy',
        dayGroups: ['g-a'],
        startTime: '07:00',
        endTime: undefined,
        eventTitle: 'Msza poranna',
        placeName: 'Sanktuarium',
        address: undefined,
        description: undefined,
        eventGroups: [],
        startsAt: '2026-08-01T07:00:00.000Z',
        endsAt: undefined,
      },
      {
        dayNumber: 1,
        date: '2026-08-01',
        dayTitle: 'Dzień pierwszy',
        dayGroups: ['g-a'],
        startTime: '08:30',
        endTime: '09:00',
        eventTitle: 'Śniadanie',
        placeName: undefined,
        address: undefined,
        description: 'Bufet',
        eventGroups: ['g-b'],
        startsAt: '2026-08-01T08:30:00.000Z',
        endsAt: '2026-08-01T09:00:00.000Z',
      },
      {
        dayNumber: 2,
        date: '2026-08-02',
        dayTitle: 'Dzień drugi',
        dayGroups: [],
        startTime: '10:00',
        endTime: undefined,
        eventTitle: 'Modlitwa',
        placeName: undefined,
        address: 'ul. Przykładowa 1',
        description: undefined,
        eventGroups: [],
        startsAt: '2026-08-02T10:00:00.000Z',
        endsAt: undefined,
      },
    ])
  })

  it('nieznana grupa daje polski błąd, a poprawne wiersze przechodzą', () => {
    const csv = [
      HEADER,
      '1;2026-08-01;Dzień 1;;07:00;;Msza;;;;',
      '2;2026-08-02;Dzień 2;Grupa Widmo;08:00;;Spotkanie;;;Grupa A;',
    ].join('\r\n')
    const parsed = parsePlanCsv(csv, groups)

    expect(parsed[0]?.error).toBeNull()
    expect(parsed[0]?.row?.eventTitle).toBe('Msza')
    expect(parsed[1]?.error).toBe('Nieznana grupa: Grupa Widmo')
    expect(parsed[1]?.row).toBeNull()
  })

  it('puste kolumny grup oznaczają wszystkie grupy ([])', () => {
    const csv = [HEADER, '1;2026-08-01;Dzień 1;;07:00;;Msza;;;;'].join('\r\n')
    const parsed = parsePlanCsv(csv, groups)

    expect(parsed[0]?.row?.dayGroups).toEqual([])
    expect(parsed[0]?.row?.eventGroups).toEqual([])
  })

  it('dopasowuje nazwy grup bez względu na wielkość liter', () => {
    expect(resolveGroupNames('grupa a, GRUPA B', groups)).toEqual({ ids: ['g-a', 'g-b'], unknown: [] })
    expect(resolveGroupNames('', groups)).toEqual({ ids: [], unknown: [] })
  })
})
