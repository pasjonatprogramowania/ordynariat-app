/**
 * PR-06: mapa po reloadzie/deep-linku startuje także wtedy, gdy sesja
 * pojawia się po zamontowaniu widoku. Leaflet jest atrapą - test liczy
 * instancje, nie renderuje kafelków.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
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
      library: { events: [], mapPoints: [] },
    },
    proxies: {
      session: null as unknown as { isAuthenticated: boolean },
    },
    leaflet: {
      maps,
      makeLayer,
      makeMap,
      map: vi.fn(() => makeMap()),
      layerGroup: vi.fn(() => {
        const layer = makeLayer()
        layers.push(layer)
        return layer
      }),
    },
  }
})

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
      divIcon: vi.fn(() => ({})),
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
    routes: [{ path: '/mapa', name: 'mapa', component: MapView }],
  })
  await router.push('/mapa')
  await router.isReady()
  const wrapper = mount(MapView, {
    global: { plugins: [Quasar, i18n, router] },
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
