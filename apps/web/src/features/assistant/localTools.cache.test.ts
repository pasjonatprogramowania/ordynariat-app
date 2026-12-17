import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MapPoint, PlanDay } from '@ordynariat/shared'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { findNearbyPointsTool, todayPlanTool } from './localTools'

// #438 / ADR-0077 (konsekwencje): wejście prosto na /asystent, zanim aplikacja wczyta treści pielgrzymki.
// Narzędzie nie może wtedy odpowiedzieć „Brak punktów”, tylko sięgnąć po dane z cache repozytoriów.
const context = { toolCallId: 'call-1', signal: new AbortController().signal }

const point: MapPoint = {
  id: 'p1',
  pilgrimage: 'pg',
  name: 'Toaleta przy wejściu',
  category: 'toaleta',
  lat: 50.0647,
  lng: 19.946,
  isPublished: true,
}

describe('narzędzia na urządzeniu przy pustym store (#438)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 50.0647, longitude: 19.945 } } as GeolocationPosition),
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('najbliższe punkty: pusty store wczytuje dane aktywnej pielgrzymki (cache) przed odpowiedzią', async () => {
    usePilgrimageStore().activeId = 'pg'
    const library = useLibraryStore()
    const load = vi.spyOn(library, 'load').mockImplementation(async () => {
      library.mapPoints = [point]
    })
    const result = await findNearbyPointsTool.execute?.({}, context)
    expect(load).toHaveBeenCalledWith('pg')
    expect(result).toEqual({ points: [{ name: 'Toaleta przy wejściu', category: 'toaleta', distanceM: 70 }] })
  })

  it('najbliższe punkty: gdy punkty są już w store, nie wczytuje ich ponownie', async () => {
    usePilgrimageStore().activeId = 'pg'
    const library = useLibraryStore()
    library.mapPoints = [point]
    const load = vi.spyOn(library, 'load').mockResolvedValue()
    await findNearbyPointsTool.execute?.({}, context)
    expect(load).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'o 12:00 UTC', now: new Date('2026-06-15T12:00:00.000Z'), date: '2026-06-15' },
    { label: 'o 23:30 czasu lokalnego', now: new Date(2026, 11, 15, 23, 30), date: '2026-12-15' },
  ])(
    'plan na dziś: $label, pusty store wczytuje dane aktywnej pielgrzymki przed odpowiedzią',
    async ({ now, date }) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(now)
      usePilgrimageStore().activeId = 'pg'
      const library = useLibraryStore()
      const day: PlanDay = {
        id: 'd1',
        pilgrimage: 'pg',
        date: `${date} 00:00:00.000Z`,
        dayNumber: 1,
        title: 'Dzień pierwszy',
        isPublished: true,
        groups: [],
      }
      const load = vi.spyOn(library, 'load').mockImplementation(async () => {
        library.planDays = [day]
      })
      const result = await todayPlanTool.execute?.({}, context)
      expect(load).toHaveBeenCalledWith('pg')
      expect(result).toEqual({ day: { title: 'Dzień pierwszy', dayNumber: 1 }, nextEvent: null })
    },
  )

  it('bez aktywnej pielgrzymki nie wczytuje niczego i zwraca dotychczasowy komunikat', async () => {
    usePilgrimageStore().activeId = ''
    const library = useLibraryStore()
    const load = vi.spyOn(library, 'load').mockResolvedValue()
    expect(await findNearbyPointsTool.execute?.({}, context)).toEqual({ error: 'Brak punktów na mapie.' })
    expect(load).not.toHaveBeenCalled()
  })
})
