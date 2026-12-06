/**
 * PR-06: mapa po reloadzie/deep-linku startuje także wtedy, gdy sesja
 * pojawia się po zamontowaniu widoku. Leaflet jest atrapą - test liczy
 * instancje, nie renderuje kafelków.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QChip, QItem, QItemLabel, QItemSection, QList, QScrollArea, Quasar } from 'quasar'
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
      pilgrimage: { active: { id: 'p1', name: 'Pielgrzymka A' } },
      library: {
        events: [] as { id: string }[],
        mapPoints: [] as {
          id: string
          name: string
          lat: number
          lng: number
          category: string
        }[],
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
      components: { QBanner, QBtn, QChip, QItem, QItemLabel, QItemSection, QList, QScrollArea },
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

    await wrapper.findAll('.q-item')[0]!.trigger('click')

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
    state.library.mapPoints = []
    state.library.events = []
    localStorage.clear()
  })

  it('przekazuje procent z ustawień kontenerowi mapy jako --map-height', async () => {
    useUiStore().setMapHeight(40)
    proxies.session.isAuthenticated = true
    const wrapper = await mountMap()

    const canvas = wrapper.find('.map-canvas').element as HTMLElement
    expect(canvas.style.getPropertyValue('--map-height')).toBe('40')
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
