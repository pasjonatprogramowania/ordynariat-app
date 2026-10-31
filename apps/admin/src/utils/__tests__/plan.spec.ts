/**
 * Helpery planu: slug wydarzenia, walidacja, sortowanie i grupowanie.
 */
import { describe, expect, it } from 'vitest'
import type { PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import {
  EVENT_TYPES,
  eventTypeKey,
  groupEventsByDay,
  planEventFormDefaults,
  sortPlanDays,
  sortPlanEvents,
  suggestEventSlug,
  syncEventSlug,
  toPlanEventPayload,
  toPlanDayPayload,
  validatePlanDayForm,
  validatePlanEventForm,
} from '../plan'

describe('suggestEventSlug / syncEventSlug', () => {
  it('slug z polskiego tytułu', () => {
    expect(suggestEventSlug('Msza Święta na Jasnej Górze')).toBe('msza-swieta-na-jasnej-gorze')
  })

  it('ręczny slug nie jest nadpisywany nowym tytułem', () => {
    const touched = { ...planEventFormDefaults('d1'), slug: 'moj-slug', slugTouched: true }
    expect(syncEventSlug(touched, 'Nowy tytuł').slug).toBe('moj-slug')
  })

  it('nietknięty slug podąża za tytułem', () => {
    expect(syncEventSlug(planEventFormDefaults('d1'), 'Apel Jasnogórski').slug).toBe('apel-jasnogorski')
  })
})

describe('validatePlanDayForm', () => {
  it('poprawny dzień nie ma błędów', () => {
    expect(
      validatePlanDayForm({ dayNumber: '1', date: '2026-08-06', title: '', route: '', isPublished: true }),
    ).toEqual({})
  })

  it('numer dnia musi być dodatnią liczbą całkowitą, data jest wymagana', () => {
    const errors = validatePlanDayForm({ dayNumber: '0', date: '', title: '', route: '', isPublished: true })
    expect(errors.dayNumber).toBe('validation.dayNumber')
    expect(errors.date).toBe('validation.date')
  })
})

describe('validatePlanEventForm', () => {
  it('poprawne wydarzenie nie ma błędów', () => {
    expect(
      validatePlanEventForm({
        ...planEventFormDefaults('d1'),
        title: 'Msza',
        slug: 'msza',
        startsAt: '2026-08-06T07:00',
      }),
    ).toEqual({})
  })

  it('wymaga tytułu, sluga i godziny startu', () => {
    const errors = validatePlanEventForm(planEventFormDefaults('d1'))
    expect(errors.title).toBe('validation.title')
    expect(errors.slug).toBe('validation.slug')
    expect(errors.startsAt).toBe('validation.startAt')
  })

  it('pojedyncza współrzędna to błąd (lat bez lng i odwrotnie)', () => {
    const onlyLat = validatePlanEventForm({
      ...planEventFormDefaults('d1'),
      title: 'T',
      slug: 't',
      startsAt: '2026-08-06T07:00',
      lat: '52.2',
      lng: '',
      placeName: '',
      address: '',
      description: '',
      sortOrder: '',
      endsAt: '',
      type: 'mass',
      dayId: 'd1',
      slugTouched: false,
    })
    expect(onlyLat.lng).toBe('validation.lng')
  })

  it('nie-liczbowe współrzędne są odrzucane', () => {
    const errors = validatePlanEventForm({
      ...planEventFormDefaults('d1'),
      title: 'T',
      slug: 't',
      startsAt: '2026-08-06T07:00',
      lat: 'nie-liczba',
      lng: '21',
    })
    expect(errors.lat).toBe('validation.lat')
  })
})

describe('toPlanEventPayload / toPlanDayPayload', () => {
  it('payload wydarzenia zawiera pielgrzymkę i dzień', () => {
    const payload = toPlanEventPayload(
      {
        ...planEventFormDefaults('d1'),
        title: ' Msza ',
        slug: 'Msza ',
        startsAt: '2026-08-06T07:00',
        type: 'mass',
      },
      'p1',
    )
    expect(payload).toMatchObject({ pilgrimage: 'p1', day: 'd1', title: 'Msza', type: 'mass' })
  })

  it('payload dnia zawiera pielgrzymkę i numer', () => {
    expect(
      toPlanDayPayload(
        { dayNumber: '2', date: '2026-08-07', title: '', route: '', isPublished: false },
        'p1',
      ),
    ).toMatchObject({
      pilgrimage: 'p1',
      dayNumber: 2,
      isPublished: false,
    })
  })
})

describe('sortowanie i grupowanie', () => {
  const day = (id: string, dayNumber: number): PlanDay => ({
    id,
    pilgrimage: 'p1',
    date: '2026-08-06',
    dayNumber,
    isPublished: true,
  })
  const event = (id: string, dayId: string, startsAt: string, sortOrder?: number): PilgrimageEvent => ({
    id,
    pilgrimage: 'p1',
    day: dayId,
    slug: id,
    title: id,
    type: 'mass',
    startsAt,
    sortOrder,
  })

  it('dni rosnąco po numerze', () => {
    expect(sortPlanDays([day('b', 2), day('a', 1)]).map((d) => d.id)).toEqual(['a', 'b'])
  })

  it('wydarzenia: sortOrder przed godziną startu', () => {
    const sorted = sortPlanEvents([
      event('late', 'd1', '2026-08-06T06:00', 2),
      event('early', 'd1', '2026-08-06T09:00', 1),
    ])
    expect(sorted.map((e) => e.id)).toEqual(['early', 'late'])
  })

  it('grupowanie po dniu', () => {
    const grouped = groupEventsByDay([
      event('e1', 'd1', '2026-08-06T07:00'),
      event('e2', 'd2', '2026-08-07T07:00'),
    ])
    expect(Object.keys(grouped).sort()).toEqual(['d1', 'd2'])
  })

  it('wszystkie typy mają klucz i18n', () => {
    for (const type of EVENT_TYPES) expect(eventTypeKey(type)).toBe(`plan.eventType.${type}`)
  })
})
