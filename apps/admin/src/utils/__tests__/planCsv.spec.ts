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
    expect(formatTimeHm('2026-08-01T07:05:00.000Z')).toBe('09:05')
    expect(formatTimeHm('2026-01-01 07:05:00.000Z')).toBe('08:05')
    expect(formatTimeHm('')).toBe('')
    expect(formatTimeHm('brak daty')).toBe('')
  })

  it.each([
    ['lato', '2026-08-01', '07:00', '2026-08-01T05:00:00.000Z'],
    ['zima', '2026-01-10', '07:00', '2026-01-10T06:00:00.000Z'],
    ['późny wieczór', '2026-08-01', '23:30', '2026-08-01T21:30:00.000Z'],
    ['tuż po północy', '2026-08-01', '00:30', '2026-07-31T22:30:00.000Z'],
    ['dzień zmiany czasu, przed', '2026-03-29', '01:30', '2026-03-29T00:30:00.000Z'],
    ['dzień zmiany czasu, po', '2026-03-29', '03:30', '2026-03-29T01:30:00.000Z'],
    ['jesienna zmiana czasu', '2026-10-25', '07:00', '2026-10-25T06:00:00.000Z'],
  ])('czyta godziny jako czas polski: %s', (_name, date, time, iso) => {
    const [parsed] = parsePlanCsv([HEADER, `1;${date};Dzień;;${time};${time};Msza;;;;`].join('\r\n'), groups)

    expect(parsed?.row?.startsAt).toBe(iso)
    expect(parsed?.row?.endsAt).toBe(iso)
    expect(formatTimeHm(iso)).toBe(time)
  })

  it('godzina pominięta wiosną nie wywraca importu, a niemożliwa data lub godzina jest odrzucana', () => {
    const errorOf = (date: string, time: string): string | null | undefined =>
      parsePlanCsv([HEADER, `1;${date};Dzień;;${time};;Msza;;;;`].join('\r\n'), groups)[0]?.error

    expect(errorOf('2026-03-29', '02:30')).toBeNull()
    expect(errorOf('2026-08-01', '25:00')).toBe('Godzina od musi być w formacie GG:MM.')
    expect(errorOf('2026-02-30', '07:00')).toBe('Data musi być w formacie RRRR-MM-DD.')
    expect(errorOf('2026-13-01', '07:00')).toBe('Data musi być w formacie RRRR-MM-DD.')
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
        startTime: '09:00',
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
        startTime: '10:30',
        endTime: '11:00',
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
        startTime: '12:00',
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
