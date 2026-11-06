import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useNetworkStatus } from '../composables/useNetworkStatus'
import NetworkStatusBar from '../components/NetworkStatusBar.vue'

let online = true

const Probe = defineComponent({
  setup() {
    return useNetworkStatus()
  },
  render: () => null,
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: { offline: { banner: 'Brak połączenia - dane z urządzenia', stale: 'Dane mogą być nieaktualne' } },
  },
})

const mountBar = (lastUpdatedAt: string | null = null, stale = false) =>
  mount(NetworkStatusBar, {
    props: { lastUpdatedAt, stale },
    global: { plugins: [Quasar, i18n] },
  })

const setCordovaConnection = (type: string | undefined): void => {
  Object.defineProperty(window.navigator, 'connection', {
    configurable: true,
    get: () => (type === undefined ? undefined : { type }),
  })
}

beforeEach(() => {
  online = true
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online })
  setCordovaConnection(undefined)
})

afterEach(() => {
  document.body.innerHTML = ''
  Reflect.deleteProperty(window.navigator, 'connection')
})

describe('useNetworkStatus', () => {
  it('reaguje na zdarzenie offline i online', async () => {
    const wrapper = mount(Probe)
    const state = wrapper.vm as unknown as { isOnline: boolean }

    online = false
    window.dispatchEvent(new Event('offline'))
    await nextTick()
    expect(state.isOnline).toBe(false)

    online = true
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(state.isOnline).toBe(true)
    wrapper.unmount()
  })

  it('nieudane żądanie ustawia offline mimo navigator.onLine = true', async () => {
    const wrapper = mount(Probe)
    const state = wrapper.vm as unknown as {
      isOnline: boolean
      reportNetworkFailure: () => void
    }

    state.reportNetworkFailure()
    await nextTick()
    expect(state.isOnline).toBe(false)
    wrapper.unmount()
  })

  it('udane żądanie przywraca online', async () => {
    const wrapper = mount(Probe)
    const state = wrapper.vm as unknown as {
      isOnline: boolean
      reportNetworkFailure: () => void
      reportNetworkSuccess: () => void
    }

    state.reportNetworkFailure()
    state.reportNetworkSuccess()
    await nextTick()
    expect(state.isOnline).toBe(true)
    wrapper.unmount()
  })

  it('reaguje na zdarzenia offline/online wysyłane przez plugin na document', async () => {
    const wrapper = mount(Probe)
    const state = wrapper.vm as unknown as { isOnline: boolean }

    setCordovaConnection('none')
    document.dispatchEvent(new Event('offline'))
    await nextTick()
    expect(state.isOnline).toBe(false)

    setCordovaConnection('wifi')
    document.dispatchEvent(new Event('online'))
    await nextTick()
    expect(state.isOnline).toBe(true)
    wrapper.unmount()
  })

  it('po deviceready czyta stan z cordova-plugin-network-information', async () => {
    setCordovaConnection(undefined)
    const wrapper = mount(Probe)
    const state = wrapper.vm as unknown as { isOnline: boolean }

    setCordovaConnection('none')
    document.dispatchEvent(new Event('deviceready'))
    await nextTick()
    expect(state.isOnline).toBe(false)

    setCordovaConnection('wifi')
    document.dispatchEvent(new Event('online'))
    await nextTick()
    expect(state.isOnline).toBe(true)
    wrapper.unmount()
  })
})

describe('NetworkStatusBar', () => {
  it('pokazuje pasek offline z testid', async () => {
    const wrapper = mountBar()
    online = false
    window.dispatchEvent(new Event('offline'))
    await nextTick()

    expect(wrapper.find('[data-testid="network-status-bar"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="network-offline-text"]').text()).toContain('Brak połączenia')
    expect(wrapper.find('[data-testid="network-stale-text"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('pokazuje oznaczenie nieaktualnych danych, gdy sieć działa', async () => {
    const wrapper = mountBar(new Date().toISOString(), true)
    await nextTick()

    expect(wrapper.get('[data-testid="network-stale-text"]').text()).toContain('nieaktualne')
    expect(wrapper.find('[data-testid="network-offline-text"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('nie pokazuje paska dla starych danych, gdy sieć działa', async () => {
    const twentyMinutesAgo = new Date(Date.now() - 20 * 60_000).toISOString()
    const wrapper = mountBar(twentyMinutesAgo)
    await nextTick()

    expect(wrapper.find('[data-testid="network-status-bar"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('nie zajmuje miejsca, gdy sieć działa i dane są świeże', async () => {
    const wrapper = mountBar(new Date().toISOString())
    await nextTick()

    expect(wrapper.find('[data-testid="network-status-bar"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('przy braku danych nie pokazuje czasu i nie rzuca', async () => {
    const wrapper = mountBar(null)
    online = false
    window.dispatchEvent(new Event('offline'))
    await nextTick()

    expect(wrapper.find('[data-testid="network-stale-text"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
