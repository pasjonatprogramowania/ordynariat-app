// ADR-0105: /msza to odbiornik transmisji tłumaczenia mszy (strumień audio z Icecasta).
// Telefon nie pobiera modeli; słuchać może zalogowany użytkownik z biletem z API.
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, QChip, QIcon, QInput, QSlider, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, ok } from '@ordynariat/shared'
import i18n from '@/i18n'
import { useLiveMassStore } from '@/stores/liveMass'
import LiveMassView from '../LiveMassView.vue'

const harness = vi.hoisted(() => {
  const repos = { liveMass: { status: vi.fn(), ticket: vi.fn() } }
  const session = { isAuthenticated: true, loadRepos: async () => repos }
  return { repos, session }
})

vi.mock('@/stores/session', () => ({
  sessionClient: { url: 'https://app.example.org' },
  useSessionStore: () => harness.session,
}))

const play = vi.fn<() => Promise<void>>()
/** Każdy test może zamontować kilka Pinii - wszystkie odtwarzacze zdejmują listenery `document`. */
const mountedStores: Array<ReturnType<typeof useLiveMassStore>> = []
const pause = vi.fn()

async function mountView(path = '/msza') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/msza', name: 'msza', component: LiveMassView },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(LiveMassView, {
    global: {
      plugins: [pinia, Quasar, i18n, router],
      components: { QBanner, QBtn, QCard, QCardSection, QChip, QIcon, QInput, QSlider },
    },
    attachTo: document.body,
  })
  await flushPromises()
  const store = useLiveMassStore()
  mountedStores.push(store)
  return { wrapper, router, store }
}

const audio = (): HTMLAudioElement =>
  document.querySelector('[data-testid="live-mass-audio"]') as HTMLAudioElement

beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  localStorage.clear()
  harness.session.isAuthenticated = true
  harness.repos.liveMass.status.mockReset().mockResolvedValue(ok({ live: true }))
  harness.repos.liveMass.ticket
    .mockReset()
    .mockResolvedValue(
      ok({ ticket: 't1', streamUrl: '/live/msza.mp3?ticket=t1', expiresAt: '2026-12-17T10:05:00Z' }),
    )
  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})

afterEach(() => {
  for (const store of mountedStores.splice(0)) store.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('LiveMassView - odbiornik transmisji (ADR-0105)', () => {
  it('nie pokazuje żadnych kontrolek modeli ani pobierania', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.text()).not.toMatch(/model|pobierz/i)
    wrapper.unmount()
  })

  it('pokazuje „Na żywo” i przycisk Słuchaj, gdy trwa transmisja', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Na żywo')
    expect(wrapper.get('[data-testid="live-mass-listen"]').text()).toContain('Słuchaj')
    wrapper.unmount()
  })

  it('pokazuje „Tłumacz na żywo” dla trybu voice, a „Tłumaczenie automatyczne” dla machine', async () => {
    harness.repos.liveMass.status.mockResolvedValue(ok({ live: true, mode: 'voice' }))
    const voice = await mountView()
    expect(voice.wrapper.get('[data-testid="live-mass-mode"]').text()).toBe('Tłumacz na żywo')
    voice.wrapper.unmount()

    harness.repos.liveMass.status.mockResolvedValue(ok({ live: true, mode: 'machine' }))
    const machine = await mountView()
    expect(machine.wrapper.get('[data-testid="live-mass-mode"]').text()).toBe('Tłumaczenie automatyczne')
    machine.wrapper.unmount()
  })

  it('bez transmisji pokazuje „Brak transmisji” i blokuje Słuchaj', async () => {
    harness.repos.liveMass.status.mockResolvedValue(ok({ live: false }))
    const { wrapper } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Brak transmisji')
    expect(wrapper.get('[data-testid="live-mass-listen"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('Słuchaj pobiera bilet i odtwarza strumień z adresu serwera; Zatrzymaj wyłącza dźwięk', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)
    expect(audio().src).toBe('https://app.example.org/live/msza.mp3?ticket=t1')
    // 1× synchroniczny cichy unlock iOS w geście kliknięcia + 1× właściwy strumień po bilecie
    expect(play).toHaveBeenCalledTimes(2)
    audio().dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(wrapper.get('[data-testid="live-mass-listen"]').text()).toContain('Zatrzymaj')

    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(pause).toHaveBeenCalled()
    expect(audio().getAttribute('src')).toBeNull()
    expect(wrapper.get('[data-testid="live-mass-listen"]').text()).toContain('Słuchaj')
    wrapper.unmount()
  })

  it('zerwany strumień: komunikat o ponownym łączeniu i nowy bilet', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))
    audio().dispatchEvent(new Event('error'))
    await flushPromises()
    expect(wrapper.text()).toContain('łączę ponownie')
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)
    // 1× unlock + 1× pierwszy strumień + 1× reconnect
    expect(play).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('błąd biletu pokazuje komunikat i przycisk ponowienia', async () => {
    harness.repos.liveMass.ticket.mockResolvedValue(fail({ kind: 'server', message: 'x', retryable: true }))
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Nie udało się połączyć')
    // Synchroniczny unlock iOS uruchamia się przed żądaniem biletu, ale sam strumień nie startuje i src zostaje wyczyszczone.
    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().getAttribute('src')).toBeNull()
    wrapper.unmount()
  })

  it('gość widzi stan transmisji i zachętę do logowania zamiast przycisku Słuchaj', async () => {
    harness.session.isAuthenticated = false
    const { wrapper, router } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Na żywo')
    expect(wrapper.find('[data-testid="live-mass-listen"]').exists()).toBe(false)
    await wrapper.get('[data-testid="live-mass-login"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('logowanie')
    wrapper.unmount()
  })

  it('odpytuje status co 10 s i przestaje po wyjściu z widoku', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { wrapper } = await mountView()
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(2)
  })

  it('źródło Adres: odtwarza wpisany adres HTTPS bez biletu i zapamiętuje go', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper
      .get('[data-testid="live-mass-address"] input')
      .setValue('https://tunel.example.org/s/tok/stream.mp3')
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(harness.repos.liveMass.ticket).not.toHaveBeenCalled()
    expect(audio().src).toBe('https://tunel.example.org/s/tok/stream.mp3')
    expect(play).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('ordynariat.liveMass.address')).toBe(
      'https://tunel.example.org/s/tok/stream.mp3',
    )
    wrapper.unmount()
  })

  it('źródło Adres: odrzuca adres bez https i pokazuje błąd', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper.get('[data-testid="live-mass-address"] input').setValue('http://tunel.example.org')
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(play).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('HTTPS')
    expect(audio().getAttribute('src')).toBeNull()
    wrapper.unmount()
  })

  it('źródło Adres: wczytuje zapamiętany adres i czyści go przyciskiem Wyczyść', async () => {
    localStorage.setItem('ordynariat.liveMass.address', 'https://tunel.example.org/s/abc/stream.mp3')
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await flushPromises()
    const input = wrapper.get('[data-testid="live-mass-address"] input').element as HTMLInputElement
    expect(input.value).toBe('https://tunel.example.org/s/abc/stream.mp3')
    await wrapper.get('[data-testid="live-mass-clear-address"]').trigger('click')
    await flushPromises()
    expect(input.value).toBe('')
    expect(localStorage.getItem('ordynariat.liveMass.address')).toBeNull()
    wrapper.unmount()
  })

  it('źródło Adres: gość może słuchać bez logowania', async () => {
    harness.session.isAuthenticated = false
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper
      .get('[data-testid="live-mass-address"] input')
      .setValue('https://tunel.example.org/s/tok/stream.mp3')
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="live-mass-login"]').exists()).toBe(false)
    expect(play).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('zmiana źródła zatrzymuje odtwarzanie', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(play).toHaveBeenCalledTimes(2)
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await flushPromises()
    expect(pause).toHaveBeenCalled()
    expect(audio().getAttribute('src')).toBeNull()
    wrapper.unmount()
  })

  it('źródło Adres: zerwany strumień łączy ponownie ten sam adres bez biletu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper
      .get('[data-testid="live-mass-address"] input')
      .setValue('https://tunel.example.org/s/tok/stream.mp3')
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))
    audio().dispatchEvent(new Event('error'))
    await flushPromises()
    expect(wrapper.text()).toContain('łączę ponownie')
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(harness.repos.liveMass.ticket).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('odmontowanie widoku nie przerywa odtwarzania w tle (#617, ADR-0112)', async () => {
    const { wrapper, store } = await mountView()
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(store.state).toBe('playing')
    pause.mockClear()

    wrapper.unmount()
    await flushPromises()
    expect(pause).not.toHaveBeenCalled()
    expect(store.state).toBe('playing')
    expect(audio().src).toBe('https://app.example.org/live/msza.mp3?ticket=t1')
  })

  describe('parowanie kodem QR i linkiem (ADR-0114, #652)', () => {
    const STREAM = 'https://tunel.example.org/s/qr/stream.mp3'
    const PREVIOUS = 'https://tunel.example.org/s/stary/stream.mp3'
    const scanner = (wrapper: Awaited<ReturnType<typeof mountView>>['wrapper']) =>
      wrapper.findComponent({ name: 'ChatQrScannerDialog' })

    it('przycisk „Skanuj kod QR” (min. 44 px) otwiera skaner kamerą', async () => {
      const { wrapper } = await mountView()
      const button = wrapper.get('[data-testid="live-mass-scan-qr"]')
      expect(button.text()).toContain('Skanuj kod QR')
      expect(button.classes()).toContain('utd-live-toggle')
      expect(scanner(wrapper).props('modelValue')).toBe(false)
      await button.trigger('click')
      expect(scanner(wrapper).props('modelValue')).toBe(true)
      wrapper.unmount()
    })

    it('zeskanowany link /msza?adres=… przełącza na Adres, wpisuje i zapamiętuje strumień', async () => {
      const { wrapper, store } = await mountView()
      scanner(wrapper).vm.$emit('scanned', `https://app.example.org/msza?adres=${encodeURIComponent(STREAM)}`)
      await flushPromises()
      expect(store.source).toBe('address')
      const input = wrapper.get('[data-testid="live-mass-address"] input').element as HTMLInputElement
      expect(input.value).toBe(STREAM)
      expect(localStorage.getItem('ordynariat.liveMass.address')).toBe(STREAM)
      expect(wrapper.get('[data-testid="live-mass-paired"]').text()).toContain('Sparowano')
      expect(play).not.toHaveBeenCalled()
      wrapper.unmount()
    })

    it('zeskanowany kod ?zrodlo=serwer przełącza źródło na Serwer', async () => {
      const { wrapper, store } = await mountView()
      await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
      scanner(wrapper).vm.$emit('scanned', 'https://app.example.org/msza?zrodlo=serwer')
      await flushPromises()
      expect(store.source).toBe('server')
      expect(wrapper.find('[data-testid="live-mass-paired"]').exists()).toBe(true)
      wrapper.unmount()
    })

    it('niepoprawny kod pokazuje błąd i nie nadpisuje poprzedniego adresu', async () => {
      localStorage.setItem('ordynariat.liveMass.address', PREVIOUS)
      const { wrapper, store } = await mountView()
      await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
      for (const raw of ['http://tunel.example.org/a.mp3', 'javascript:alert(1)', 'ordynariat-obecnosc']) {
        scanner(wrapper).vm.$emit('scanned', raw)
        await flushPromises()
        expect(wrapper.get('[data-testid="live-mass-scan-error"]').text()).toContain(
          'To nie jest kod transmisji',
        )
        expect(store.address).toBe(PREVIOUS)
        expect(localStorage.getItem('ordynariat.liveMass.address')).toBe(PREVIOUS)
      }
      expect(wrapper.find('[data-testid="live-mass-paired"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('wejście z linku ?adres=https://… ustawia Adres, wpisuje strumień i czyści parametry', async () => {
      const { wrapper, router, store } = await mountView(`/msza?adres=${encodeURIComponent(STREAM)}`)
      await flushPromises()
      expect(store.source).toBe('address')
      const input = wrapper.get('[data-testid="live-mass-address"] input').element as HTMLInputElement
      expect(input.value).toBe(STREAM)
      expect(localStorage.getItem('ordynariat.liveMass.address')).toBe(STREAM)
      expect(router.currentRoute.value.fullPath).toBe('/msza')
      expect(wrapper.find('[data-testid="live-mass-paired"]').exists()).toBe(true)
      expect(play).not.toHaveBeenCalled()
      wrapper.unmount()
    })

    it('link z adresem http:// pokazuje błąd i zostawia poprzedni adres', async () => {
      localStorage.setItem('ordynariat.liveMass.address', PREVIOUS)
      const { wrapper, router, store } = await mountView('/msza?adres=http%3A%2F%2Fevil.example.com%2Fa.mp3')
      await flushPromises()
      expect(store.address).toBe(PREVIOUS)
      expect(store.source).toBe('server')
      expect(wrapper.find('[data-testid="live-mass-scan-error"]').exists()).toBe(true)
      expect(router.currentRoute.value.fullPath).toBe('/msza')
      wrapper.unmount()
    })

    it('komunikat parowania znika po Słuchaj, zmianie źródła lub edycji adresu', async () => {
      const { wrapper } = await mountView()
      const paired = () => wrapper.find('[data-testid="live-mass-paired"]').exists()
      scanner(wrapper).vm.$emit('scanned', STREAM)
      await flushPromises()
      expect(paired()).toBe(true)
      await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
      expect(paired()).toBe(false)

      scanner(wrapper).vm.$emit('scanned', STREAM)
      await flushPromises()
      await wrapper.get('[data-testid="live-mass-address"] input').setValue(PREVIOUS)
      expect(paired()).toBe(false)

      scanner(wrapper).vm.$emit('scanned', 'https://app.example.org/msza?adres=x')
      await flushPromises()
      expect(wrapper.find('[data-testid="live-mass-scan-error"]').exists()).toBe(true)
      await wrapper.get('[data-testid="live-mass-source-server"]').trigger('click')
      expect(wrapper.find('[data-testid="live-mass-scan-error"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('zwykłe wejście na /msza nie pokazuje komunikatów parowania', async () => {
      const { wrapper } = await mountView()
      expect(wrapper.find('[data-testid="live-mass-paired"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="live-mass-scan-error"]').exists()).toBe(false)
      wrapper.unmount()
    })
  })

  it('przełącznik Wake Lock to przycisk switch (bez ukrytego inputu 0×0) i przełącza keepAwake', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: vi.fn().mockResolvedValue({ release: vi.fn(), addEventListener: vi.fn() }) },
      configurable: true,
    })
    const { wrapper, store } = await mountView()
    const toggle = wrapper.get('[data-testid="live-mass-keep-awake"]')
    expect(toggle.element.tagName).toBe('BUTTON')
    expect(toggle.attributes('role')).toBe('switch')
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(wrapper.findAll('input')).toHaveLength(0)

    await toggle.trigger('click')
    await flushPromises()
    expect(store.keepAwake).toBe(true)
    expect(toggle.attributes('aria-checked')).toBe('true')
    wrapper.unmount()
  })
})

describe('LiveMassView - status przy źródle Adres / Tunel (#664)', () => {
  const STREAM = 'https://tunel.example.org/s/tok/stream.mp3'
  const OFFLINE_HINT = 'Transmisja jeszcze się nie zaczęła'
  const connection = (wrapper: Awaited<ReturnType<typeof mountView>>['wrapper']) =>
    wrapper.get('[data-testid="live-mass-connection"]')

  beforeEach(() => {
    harness.repos.liveMass.status.mockResolvedValue(ok({ live: false, mode: 'machine' }))
  })

  it('Serwer: chip Icecasta „Brak transmisji” i podpowiedź bez zmian, bez chipu połączenia', async () => {
    const { wrapper } = await mountView()
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Brak transmisji')
    expect(wrapper.text()).toContain(OFFLINE_HINT)
    expect(wrapper.find('[data-testid="live-mass-connection"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('Adres: zamiast „Brak transmisji” pokazuje stan połączenia odtwarzacza', async () => {
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper.get('[data-testid="live-mass-address"] input').setValue(STREAM)
    expect(wrapper.find('[data-testid="live-mass-status"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Brak transmisji')
    expect(wrapper.text()).not.toContain(OFFLINE_HINT)
    expect(connection(wrapper).text()).toContain('Gotowe do połączenia')
    expect(connection(wrapper).attributes('aria-live')).toBe('polite')

    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(connection(wrapper).text()).toContain('Łączenie')
    audio().dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(connection(wrapper).text()).toContain('Połączono')
    wrapper.unmount()
  })

  it('Adres: błąd odtwarzania pokazuje „Błąd połączenia”', async () => {
    play.mockRejectedValue(new Error('network'))
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper
      .get('[data-testid="live-mass-address"] input')
      .setValue('https://radio.example.org/live.mp3')
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(connection(wrapper).text()).toContain('Błąd połączenia')
    wrapper.unmount()
  })

  it('Adres z tunelu, który jeszcze nie odpowiada: czekanie zamiast błędu i słabego zasięgu', async () => {
    play.mockRejectedValue(new Error('network'))
    const { wrapper } = await mountView()
    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await wrapper.get('[data-testid="live-mass-address"] input').setValue(STREAM)
    await wrapper.get('[data-testid="live-mass-listen"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Czekamy na początek transmisji')
    expect(wrapper.text()).not.toContain('Słaby zasięg')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(connection(wrapper).text()).toContain('Łączenie')
    expect(wrapper.get('[data-testid="live-mass-listen"]').text()).toContain('Zatrzymaj')
    wrapper.unmount()
  })

  it('Adres po zeskanowaniu kodu QR: brak serwerowego „Brak transmisji”', async () => {
    const { wrapper } = await mountView()
    wrapper.findComponent({ name: 'ChatQrScannerDialog' }).vm.$emit('scanned', STREAM)
    await flushPromises()
    expect(wrapper.find('[data-testid="live-mass-status"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(OFFLINE_HINT)
    expect(connection(wrapper).text()).toContain('Gotowe do połączenia')
    wrapper.unmount()
  })

  it('wejście z linku ?adres=… nie odpytuje statusu Icecasta', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { wrapper } = await mountView(`/msza?adres=${encodeURIComponent(STREAM)}`)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('Adres zatrzymuje polling statusu (także po powrocie karty), Serwer go wznawia', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { wrapper } = await mountView()
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="live-mass-source-address"]').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(30_000)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="live-mass-source-server"]').trigger('click')
    await flushPromises()
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(3)
    expect(wrapper.get('[data-testid="live-mass-status"]').text()).toContain('Brak transmisji')
    wrapper.unmount()
  })
})
