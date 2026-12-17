/**
 * PR-06: mapa po reloadzie/deep-linku startuje także wtedy, gdy sesja
 * pojawia się po zamontowaniu widoku. Leaflet jest atrapą - test liczy
 * instancje, nie renderuje kafelków.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QChip,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QMenu,
  QScrollArea,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useUiStore } from '@/stores/ui'
import MapView from '../MapView.vue'

const { state, leaflet, proxies } = vi.hoisted(() => {
  const layers: unknown[] = []
  const maps: unknown[] = []
  const makeLayer = () => ({
    addTo: vi.fn(function (this: unknown) {
      return this
    }),
    addLayer: vi.fn(),
    clearLayers: vi.fn(),
  })
  const makeMap = () => {
    const map = {
      setView: vi.fn(function (this: unknown) {
        return this
      }),
      on: vi.fn(),
      off: vi.fn(),
      remove: vi.fn(),
      getZoom: () => 10,
      getCenter: () => ({ lat: 0, lng: 0 }),
      project: ({ lat, lng }: { lat: number; lng: number }) => ({ x: lng, y: lat }),
      unproject: () => ({ lat: 0, lng: 0 }),
      removeLayer: vi.fn(),
      addLayer: vi.fn(),
      fitBounds: vi.fn(),
      invalidateSize: vi.fn(),
    }
    maps.push(map)
    return map
  }
  return {
    state: {
      session: { isAuthenticated: false },
      pilgrimage: { active: { id: 'p1', name: 'Pielgrzymka A' } as { id: string; name: string } | null },
      library: {
        events: [] as { id: string }[],
        mapPoints: [] as {
          id: string
          name: string
          lat: number
          lng: number
          category: string
        }[],
        loading: false,
        error: null as string | null,
        load: vi.fn(),
      },
    },
    proxies: {
      session: null as unknown as { isAuthenticated: boolean },
    },
    leaflet: {
      maps,
      makeLayer,
      makeMap,
      divIcon: vi.fn(() => ({})),
      map: vi.fn(() => makeMap()),
      layerGroup: vi.fn(() => {
        const layer = makeLayer()
        layers.push(layer)
        return layer
      }),
    },
  }
})

const { scrollToElementMock } = vi.hoisted(() => ({
  scrollToElementMock: vi.fn(),
}))

vi.mock('@/utils/scroll', () => ({
  scrollToElement: (...args: unknown[]) => scrollToElementMock(...args),
}))

vi.mock('@/stores/session', async () => {
  const { reactive } = await import('vue')
  proxies.session = reactive(state.session)
  return { useSessionStore: () => proxies.session }
})

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => state.pilgrimage,
}))

vi.mock('@/stores/library', () => ({
  useLibraryStore: () => state.library,
}))

vi.mock('leaflet', () => {
  const marker = () => ({
    bindPopup: vi.fn(function (this: unknown) {
      return this
    }),
    on: vi.fn(),
  })
  return {
    default: {
      Icon: { Default: { mergeOptions: vi.fn() } },
      map: leaflet.map,
      layerGroup: leaflet.layerGroup,
      control: { zoom: () => ({ addTo: vi.fn() }) },
      tileLayer: () => ({ addTo: vi.fn() }),
      divIcon: leaflet.divIcon,
      marker,
      polyline: marker,
      circleMarker: marker,
      latLngBounds: vi.fn(() => ({})),
      point: vi.fn(() => ({ x: 0, y: 0 })),
    },
  }
})

async function mountMap() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/mapa', name: 'mapa', component: MapView },
      { path: '/mapa/punkty', name: 'mapa-punkty', component: { template: '<div />' } },
    ],
  })
  await router.push('/mapa')
  await router.isReady()
  const wrapper = mount(MapView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBanner,
        QBtn,
        QChip,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QMenu,
        QScrollArea,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('MapView - inicjalizacja po sesji', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.layerGroup.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = false
  })

  it('montuje mapę od razu, gdy sesja jest już odtworzona', async () => {
    proxies.session.isAuthenticated = true

    const wrapper = await mountMap()

    expect(leaflet.map).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('czeka z montażem na pojawienie się sesji po reloadzie', async () => {
    const wrapper = await mountMap()
    expect(leaflet.map).not.toHaveBeenCalled()

    proxies.session.isAuthenticated = true
    await wrapper.vm.$nextTick()
    await flushPromises()

    expect(leaflet.map).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('usuwa instancję przy wylogowaniu i nie tworzy dwóch map', async () => {
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()
    const first = leaflet.maps[0] as { remove: ReturnType<typeof vi.fn> }

    proxies.session.isAuthenticated = false
    await wrapper.vm.$nextTick()
    expect(first.remove).toHaveBeenCalledTimes(1)

    proxies.session.isAuthenticated = true
    await wrapper.vm.$nextTick()
    await flushPromises()
    expect(leaflet.map).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})

describe('MapView - baner offline (issue #446)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = true
  })

  it('link i ikona nie mają ciemnej klasy tekstu, więc dziedziczą kolor banera', async () => {
    const wrapper = await mountMap()
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    const banner = wrapper.get('.map-offline')
    expect(banner.classes()).not.toContain('text-dark')
    expect(banner.get('[data-testid="map-offline-osm-link"]').classes()).not.toContain('text-dark')
    expect(banner.get('.q-icon').classes()).not.toContain('text-dark')

    window.dispatchEvent(new Event('online'))
    wrapper.unmount()
  })

  it('link w banerze ma jawnie dziedziczony kolor, bo przeglądarka nadałaby niebieski', () => {
    // Vitest uruchamia się z korzenia repo albo z apps/web; import.meta.url nie zawsze jest plikiem.
    const path = [
      resolve(process.cwd(), 'apps/web/src/views/MapView.vue'),
      resolve(process.cwd(), 'src/views/MapView.vue'),
    ].find((candidate) => existsSync(candidate))
    expect(path, 'brak MapView.vue').toBeDefined()
    expect(readFileSync(path ?? '', 'utf8')).toMatch(/\.map-offline a\s*\{[^}]*color:\s*inherit/)
  })
})

describe('MapView - panel użytkownika bez zapisu punktów', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.layerGroup.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = false
    state.library.mapPoints = []
    state.library.events = []
  })

  it('nie renderuje przycisku Zapisz punkt', async () => {
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    expect(wrapper.find('[data-testid="map-save-point"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('kontener mapy ma klasę map-canvas (zaokrąglone rogi jak w panelu admina)', async () => {
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    expect(wrapper.find('.map-canvas').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('MapView - focusPoint przez kontener AppShell', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.layerGroup.mockClear()
    leaflet.maps.length = 0
    scrollToElementMock.mockClear()
    proxies.session.isAuthenticated = false
    state.library.mapPoints = [{ id: 'p1', name: 'Punkt A', lat: 52.2, lng: 21.1, category: 'inne' }]
    state.library.events = []
  })

  it('klik na liście przewija helperem scrollToElement, nie natywnym scrollIntoView', async () => {
    const spy = vi.fn()
    Element.prototype.scrollIntoView = spy as unknown as typeof Element.prototype.scrollIntoView
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    await wrapper.find('[data-testid="map-show-point"]').trigger('click')

    expect(scrollToElementMock).toHaveBeenCalledTimes(1)
    expect(scrollToElementMock.mock.calls[0]![0]).toBeInstanceOf(Element)
    expect(spy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('udostępnia przycisk prowadzący do moich punktów mapy (/mapa/punkty)', async () => {
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    const link = wrapper.find('[data-testid="map-saved-points-btn"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/mapa/punkty')
    wrapper.unmount()
  })

  it('markery pinezek i klastrów mają co najmniej 44x44px strefy dotyku', async () => {
    proxies.session.isAuthenticated = true
    state.library.mapPoints = [{ id: 'p1', name: 'Punkt A', lat: 52.2, lng: 21.1, category: 'inne' }]
    const wrapper = await mountMap()

    expect(leaflet.divIcon).toHaveBeenCalled()
    for (const call of leaflet.divIcon.mock.calls as unknown as Array<[{ iconSize?: [number, number] }]>) {
      const size = call[0]?.iconSize
      if (size) {
        expect(size[0]).toBeGreaterThanOrEqual(44)
        expect(size[1]).toBeGreaterThanOrEqual(44)
      }
    }
    wrapper.unmount()
  })
})

describe('MapView - wysokość mapy z ustawień (#366)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.maps.length = 0
    leaflet.map.mockClear()
    proxies.session.isAuthenticated = false
    state.pilgrimage.active = { id: 'p1', name: 'Pielgrzymka A' }
    state.library.mapPoints = []
    state.library.events = []
    state.library.loading = false
    state.library.error = null
    state.library.load.mockClear()
    localStorage.clear()
  })

  it('przekazuje procent z ustawień kontenerowi mapy jako --map-height', async () => {
    useUiStore().setMapHeight(40)
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    const pane = wrapper.find('.map-pane').element as HTMLElement
    expect(pane.style.getPropertyValue('--map-height')).toBe('40')
    wrapper.unmount()
  })

  it('zmiana wysokości przelicza rozmiar Leafleta dopiero po animacji (320 ms)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      proxies.session.isAuthenticated = true
      const wrapper = await mountMap()
      const map = leaflet.maps[0] as { invalidateSize: ReturnType<typeof vi.fn> }

      useUiStore().setMapHeight(40)
      await wrapper.vm.$nextTick()
      vi.advanceTimersByTime(319)
      expect(map.invalidateSize).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(map.invalidateSize).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('MapView - ukrywanie mapy i listy (#569)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = true
    state.pilgrimage.active = { id: 'p1', name: 'Pielgrzymka A' }
    state.library.mapPoints = []
    state.library.events = []
    state.library.loading = false
    state.library.error = null
    localStorage.clear()
  })

  it('przycisk Ukryj mapę chowa mapę, a Pokaż mapę ją przywraca', async () => {
    const wrapper = await mountMap()
    const button = wrapper.find('[data-testid="map-toggle-map"]')
    const canvas = (): HTMLElement => wrapper.find('[data-testid="map-canvas"]').element as HTMLElement

    expect(button.attributes('aria-label')).toBe('Ukryj mapę')
    await button.trigger('click')
    expect(canvas().style.display).toBe('none')
    expect(button.attributes('aria-label')).toBe('Pokaż mapę')

    await button.trigger('click')
    expect(canvas().style.display).toBe('')
    expect(button.attributes('aria-label')).toBe('Ukryj mapę')
    wrapper.unmount()
  })

  it('ukrycie listy rozciąga mapę, a ukrycie mapy oddaje całą wysokość liście', async () => {
    const wrapper = await mountMap()
    const pane = wrapper.find('.map-pane')

    await wrapper.find('[data-testid="map-toggle-panel"]').trigger('click')
    expect(wrapper.find('[data-testid="map-list"]').exists()).toBe(false)
    expect(pane.classes()).toContain('map-pane--full')

    await wrapper.find('[data-testid="map-toggle-map"]').trigger('click')
    expect(wrapper.find('[data-testid="map-list"]').exists()).toBe(true)
    expect(pane.classes()).toContain('map-pane--map-hidden')
    wrapper.unmount()
  })

  it('nie pozwala ukryć mapy i listy jednocześnie', async () => {
    const wrapper = await mountMap()
    const canvas = (): HTMLElement => wrapper.find('[data-testid="map-canvas"]').element as HTMLElement

    await wrapper.find('[data-testid="map-toggle-panel"]').trigger('click')
    await wrapper.find('[data-testid="map-toggle-map"]').trigger('click')

    expect(canvas().style.display).toBe('none')
    expect(wrapper.find('[data-testid="map-list"]').exists()).toBe(true)

    await wrapper.find('[data-testid="map-toggle-panel"]').trigger('click')
    expect(canvas().style.display).toBe('')
    expect(wrapper.find('[data-testid="map-list"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('po zmianie widoczności mapy przelicza rozmiar Leafleta po animacji (320 ms)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const wrapper = await mountMap()
      const map = leaflet.maps[0] as { invalidateSize: ReturnType<typeof vi.fn> }
      map.invalidateSize.mockClear()

      await wrapper.find('[data-testid="map-toggle-map"]').trigger('click')
      vi.advanceTimersByTime(319)
      expect(map.invalidateSize).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(map.invalidateSize).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('MapView - wyszukiwarka punktów (#569)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = true
    state.pilgrimage.active = { id: 'p1', name: 'Pielgrzymka A' }
    state.library.events = []
    state.library.loading = false
    state.library.error = null
    state.library.mapPoints = [
      { id: 'p1', name: 'Sanktuarium Jasna Góra', lat: 50.8, lng: 19.1, category: 'sanktuarium' },
      { id: 'p2', name: 'Parking przy rynku', lat: 52.2, lng: 21.1, category: 'parking' },
    ]
  })

  it('filtruje listę po frazie bez wielkości liter i polskich znaków', async () => {
    const wrapper = await mountMap()
    const input = wrapper.find('input[data-testid="map-search"]')

    await input.setValue('JASNA GORA')
    const items = wrapper.findAll('.q-list .q-item')
    expect(items).toHaveLength(1)
    expect(items[0]!.text()).toContain('Sanktuarium Jasna Góra')

    await input.setValue('parking')
    expect(wrapper.findAll('.q-list .q-item')).toHaveLength(1)

    await input.setValue('')
    expect(wrapper.findAll('.q-list .q-item')).toHaveLength(2)
    wrapper.unmount()
  })

  it('pusty wynik wyszukiwania ma czytelny stan zamiast pustej listy', async () => {
    const wrapper = await mountMap()

    await wrapper.find('input[data-testid="map-search"]').setValue('nie ma takiego punktu')

    expect(wrapper.find('.q-list').exists()).toBe(false)
    expect(wrapper.text()).toContain('Brak wyników wyszukiwania')
    wrapper.unmount()
  })
})

describe('MapView - stany listy i dostępność', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    leaflet.map.mockClear()
    leaflet.maps.length = 0
    proxies.session.isAuthenticated = true
    state.pilgrimage.active = { id: 'p1', name: 'Pielgrzymka A' }
    state.library.mapPoints = []
    state.library.events = []
    state.library.loading = false
    state.library.error = null
    state.library.load.mockClear()
  })

  it('pokazuje szkielet, gdy punkty się ładują', async () => {
    state.library.loading = true
    const wrapper = await mountMap()

    expect(wrapper.find('[data-testid="map-list-loading"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('pokazuje pusty stan po zakończeniu ładowania', async () => {
    const wrapper = await mountMap()

    expect(wrapper.text()).toContain('Brak punktów na mapie')
    wrapper.unmount()
  })

  it('pokazuje osobny stan bez aktywnej pielgrzymki', async () => {
    state.pilgrimage.active = null
    const wrapper = await mountMap()

    expect(wrapper.text()).toContain('Brak aktywnej pielgrzymki')
    wrapper.unmount()
  })

  it('pozwala ponowić pobranie punktów po błędzie', async () => {
    state.library.error = 'timeout'
    const wrapper = await mountMap()

    expect(wrapper.find('[data-testid="map-list-error"]').exists()).toBe(true)
    await wrapper.find('[data-testid="map-list-retry"]').trigger('click')
    expect(state.library.load).toHaveBeenCalledWith('p1', { fresh: true })
    wrapper.unmount()
  })

  it('wiersz listy nie jest klikalnym role=button (bez nested-interactive)', async () => {
    state.library.mapPoints = [{ id: 'p1', name: 'Punkt A', lat: 52.2, lng: 21.1, category: 'inne' }]
    const wrapper = await mountMap()

    const item = wrapper.find('.q-list .q-item')
    expect(item.exists()).toBe(true)
    expect(item.classes()).not.toContain('q-item--clickable')
    expect(wrapper.find('[data-testid="map-show-point"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('filtr mapy ma nazwę zgodną z przeznaczeniem i bez widocznego tekstu do konfliktu', async () => {
    const wrapper = await mountMap()
    const button = wrapper.find('[data-testid="map-filters-btn"]')

    expect(button.exists()).toBe(true)
    expect(button.attributes('aria-label')).toBe('Filtry mapy')
    wrapper.unmount()
  })
})
