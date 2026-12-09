// ADR-0068: Dysk - widok pielgrzyma. Linki przychodzą z API już przefiltrowane per grupa;
// widok nie decyduje o widoczności, tylko renderuje i nie otwiera adresów innych niż http(s).
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, QIcon, Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, ok, type DriveLink } from '@ordynariat/shared'
import i18n from '@/i18n'
import DriveView from '../DriveView.vue'

const harness = vi.hoisted(() => {
  const repos = { driveLinks: { list: vi.fn() } }
  const session = {
    isAuthenticated: true,
    user: { id: 'u1' },
    loadRepos: async () => repos,
  }
  return { repos, session, notifyCreateMock: vi.fn(), clipboardWriteMock: vi.fn() }
})

vi.mock('@/stores/session', () => ({
  sessionClient: { authToken: '' },
  useSessionStore: () => harness.session,
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'p1' }, activeId: 'p1' }),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: harness.notifyCreateMock } }
})

const link = (over: Partial<DriveLink> = {}): DriveLink => ({
  id: 'dl1',
  pilgrimage: 'p1',
  description: 'Nuty na Barkę',
  url: 'https://drive.google.com/drive/folders/nuty-a',
  groups: ['gA'],
  sortOrder: 1,
  ...over,
})

async function mountDriveView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dysk', name: 'dysk', component: DriveView },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/dysk')
  await router.isReady()

  const wrapper = mount(DriveView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QCard, QCardSection, QIcon },
    },
  })
  await flushPromises()
  return wrapper
}

const setClipboard = (writeText: ((text: string) => Promise<void>) | undefined): void => {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  })
}

beforeEach(() => {
  harness.session.isAuthenticated = true
  harness.session.loadRepos = async () => harness.repos
  harness.repos.driveLinks.list.mockReset()
  harness.notifyCreateMock.mockReset()
  harness.clipboardWriteMock.mockReset()
  harness.clipboardWriteMock.mockResolvedValue(undefined)
  setClipboard(harness.clipboardWriteMock)
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

afterEach(() => {
  document.body.innerHTML = ''
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

describe('DriveView', () => {
  it('pokazuje linki aktywnej pielgrzymki z opisem i przyciskiem Otwórz', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(ok([link()]))

    const wrapper = await mountDriveView()

    expect(harness.repos.driveLinks.list).toHaveBeenCalledWith('p1', {
      fresh: true,
      cacheScope: 'u1',
    })
    expect(wrapper.findAll('[data-testid="drive-card"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="drive-card"]').text()).toContain('Nuty na Barkę')
    const open = wrapper.find('[data-testid="drive-open"]')
    expect(open.attributes('href')).toBe('https://drive.google.com/drive/folders/nuty-a')
    expect(open.attributes('target')).toBe('_blank')
    expect(open.attributes('rel')).toContain('noopener')
  })

  it('pusta lista pokazuje stan pusty, nie błąd', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(ok([]))

    const wrapper = await mountDriveView()

    expect(wrapper.find('[data-testid="drive-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="drive-error"]').exists()).toBe(false)
  })

  it('błąd pobierania pokazuje komunikat i przycisk ponowienia', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(
      fail({ kind: 'server', message: 'Brak połączenia z serwerem', retryable: true }),
    )

    const wrapper = await mountDriveView()

    const error = wrapper.find('[data-testid="drive-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('Brak połączenia z serwerem')
  })

  it('gość nie wysyła żądania do API i widzi bramkę logowania', async () => {
    harness.session.isAuthenticated = false

    const wrapper = await mountDriveView()

    expect(harness.repos.driveLinks.list).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Zaloguj się')
  })

  it('negatywny: nie renderuje łącza z adresem innym niż http(s), np. javascript:', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(
      ok([
        link({ id: 'dl-bad', description: 'Wstrzyknięty', url: 'javascript:alert(1)' }),
        link({ id: 'dl-ok', description: 'Bezpieczny', url: 'https://example.org/nuty' }),
      ]),
    )

    const wrapper = await mountDriveView()

    const opens = wrapper.findAll('[data-testid="drive-open"]')
    expect(opens).toHaveLength(1)
    expect(opens[0]?.attributes('href')).toBe('https://example.org/nuty')
    expect(wrapper.html()).not.toContain('javascript:')
  })

  it('Skopiuj link: kopiuje adres i pokazuje potwierdzenie na górze ekranu', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(ok([link()]))
    const wrapper = await mountDriveView()

    await wrapper.find('[data-testid="drive-copy"]').trigger('click')
    await flushPromises()

    expect(harness.clipboardWriteMock).toHaveBeenCalledWith('https://drive.google.com/drive/folders/nuty-a')
    expect(harness.notifyCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'positive', position: 'top' }),
    )
  })

  it('negatywny: odmowa schowka pokazuje ostrzeżenie, bez fałszywego sukcesu', async () => {
    harness.repos.driveLinks.list.mockResolvedValue(ok([link()]))
    setClipboard(async () => {
      throw new Error('denied')
    })
    const docAsRecord = document as unknown as Record<string, unknown>
    const origExecCommand = docAsRecord.execCommand
    docAsRecord.execCommand = undefined
    try {
      const wrapper = await mountDriveView()

      await wrapper.find('[data-testid="drive-copy"]').trigger('click')
      await flushPromises()

      expect(harness.notifyCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'warning', position: 'top' }),
      )
      expect(harness.notifyCreateMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    } finally {
      docAsRecord.execCommand = origExecCommand
    }
  })

  it('offline: przy „Otwórz” mówi, że link wymaga internetu', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    harness.repos.driveLinks.list.mockResolvedValue(ok([link()]))

    const wrapper = await mountDriveView()

    expect(wrapper.find('[data-testid="drive-offline-hint"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="drive-offline-hint"]').text()).toContain('połączeniu z internetem')
  })

  it('cache po TTL: pokazuje linki bez osobnego banera offline', async () => {
    harness.repos.driveLinks.list.mockResolvedValue({ ok: true, data: [link()], stale: true })

    const wrapper = await mountDriveView()

    expect(wrapper.find('[data-testid="drive-stale-hint"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="drive-list"]').exists()).toBe(true)
  })

  it('błąd dynamicznego importu repo pokazuje komunikat zamiast cichej pustki', async () => {
    harness.session.loadRepos = async () => {
      throw new Error('chunk failed')
    }

    const wrapper = await mountDriveView()

    expect(wrapper.find('[data-testid="drive-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="drive-error"]').text()).toContain('Nie udało się wczytać danych')
    expect(wrapper.find('[data-testid="drive-empty"]').exists()).toBe(false)
  })

  it('ładowanie: aria-busy i status dla czytnika ekranu', async () => {
    let release: (value: { ok: true; data: DriveLink[] }) => void = () => {}
    harness.repos.driveLinks.list.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )

    const wrapper = await mountDriveView()

    expect(wrapper.find('.q-layout-padding').attributes('aria-busy')).toBe('true')
    const status = wrapper.find('[role="status"].drive-sr-only')
    expect(status.exists()).toBe(true)
    expect(status.text()).toContain('Wczytywanie')

    release({ ok: true, data: [] })
    await flushPromises()
    expect(wrapper.find('.q-layout-padding').attributes('aria-busy')).toBe('false')
  })
})
