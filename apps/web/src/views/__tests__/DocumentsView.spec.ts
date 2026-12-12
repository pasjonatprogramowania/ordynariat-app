import { flushPromises, mount } from '@vue/test-utils'
import type { PilgrimageDocument } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { OFFLINE_STORAGE_KEY, useOfflineStore } from '@/stores/offline'
import DocumentsView from '../DocumentsView.vue'

// Stan reaktywny: test może zmienić sesję albo pielgrzymkę, a widok zareaguje jak w aplikacji.
const { repos, sessionState, pilgrimageState } = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  return {
    repos: { documents: { list: vi.fn() } },
    sessionState: reactive({ isAuthenticated: true }),
    pilgrimageState: reactive({ id: 'p1' }),
  }
})

vi.mock('@/stores/session', () => ({
  sessionClient: {
    authToken: 'session-jwt-must-not-be-used',
    ensureFileToken: vi.fn(async () => 'file-tok-123'),
  },
  useSessionStore: () => ({
    get isAuthenticated() {
      return sessionState.isAuthenticated
    },
    loadRepos: async () => repos,
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({
    get active() {
      return { id: pilgrimageState.id }
    },
  }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

/** Zamontowane widoki - odmontowujemy po teście, żeby stare watchery nie pobierały danych. */
const mounted: Array<{ exists: () => boolean; unmount: () => void }> = []

/** Migawka w localStorage zapisana przed utworzeniem store: test widzi dokładnie to, co podano. */
const seedSnapshot = (documents: unknown[]): void => {
  localStorage.setItem(
    OFFLINE_STORAGE_KEY,
    JSON.stringify({
      songs: {},
      prayers: {},
      lastSyncAt: null,
      contacts: [],
      documents,
      personalSavedAt: null,
    }),
  )
}

async function mountDocumentsView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dokumenty', name: 'dokumenty', component: DocumentsView },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/dokumenty')
  await router.isReady()

  const wrapper = mount(DocumentsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QIcon,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QPage: QPageStub,
      },
    },
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

type MutableWindow = Window & { cordova?: unknown }

const pdf: PilgrimageDocument = {
  id: 'd1',
  pilgrimage: 'p1',
  name: 'Regulamin',
  description: 'Zasady marszu.',
  fileUrl: '/documents/regulamin.pdf',
  isPublished: true,
}

describe('DocumentsView', () => {
  beforeEach(() => {
    sessionState.isAuthenticated = true
    pilgrimageState.id = 'p1'
    repos.documents.list.mockReset()
    localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) {
      if (wrapper.exists()) wrapper.unmount()
    }
    delete (window as MutableWindow).cordova
    vi.unstubAllEnvs()
    document.body.innerHTML = ''
  })

  it('renderuje wpis PDF z podglądem, drukiem i pobieraniem', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd1',
          pilgrimage: 'p1',
          name: 'Regulamin',
          description: 'Zasady marszu.',
          fileUrl: 'https://example.com/regulamin.pdf',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()

    expect(repos.documents.list).toHaveBeenCalledWith('p1', { fresh: true })
    expect(wrapper.text()).toContain('Regulamin')
    expect(wrapper.text()).toContain('Zasady marszu.')
    expect(wrapper.text()).toContain('Podgląd')
    expect(wrapper.text()).toContain('Drukuj')
    expect(wrapper.find('a[href="https://example.com/regulamin.pdf"]').exists()).toBe(true)
  })

  it('akcje dokumentu są pod opisem, poza sekcją side (brak nachodzenia na telefonie)', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd1',
          pilgrimage: 'p1',
          name: 'Regulamin',
          description: 'Zasady marszu.',
          fileUrl: 'https://example.com/regulamin.pdf',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()
    const item = wrapper.get('.q-item')
    const actions = item.get('[data-testid="document-actions"]')

    expect(item.find('.q-item__section--side').exists()).toBe(false)
    expect(actions.element.closest('.q-item__section--main')).not.toBeNull()
  })

  it('pusta lista pokazuje pusty stan', async () => {
    repos.documents.list.mockResolvedValue({ ok: true, data: [] })

    const wrapper = await mountDocumentsView()

    expect(repos.documents.list).toHaveBeenCalledWith('p1', { fresh: true })
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Brak dokumentów dla tej pielgrzymki.')
  })

  it('wpis bez PDF nie ma podglądu ani druku, ale ma pobieranie', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd2',
          pilgrimage: 'p1',
          name: 'Zgoda RODO',
          description: 'Formularz.',
          fileUrl: 'https://example.com/zgoda.html',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).toContain('Zgoda RODO')
    expect(wrapper.text()).not.toContain('Podgląd')
    expect(wrapper.text()).not.toContain('Drukuj')
    expect(wrapper.find('a[href="https://example.com/zgoda.html"]').exists()).toBe(true)
  })

  it('błąd API z zapisanymi dokumentami pokazuje migawkę bez osobnego banera offline', async () => {
    useOfflineStore().savePilgrimageData('p1', {
      contacts: [],
      documents: [
        {
          id: 'd1',
          pilgrimage: 'p1',
          name: 'Regulamin',
          description: 'Zasady marszu.',
          fileUrl: 'https://example.com/regulamin.pdf',
          isPublished: true,
        },
      ],
    })
    repos.documents.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).toContain('Regulamin')
    expect(wrapper.text()).toContain('Podgląd')
    // Jeden wskaźnik offline w całej aplikacji: NetworkStatusBar (ADR-0079 pkt 7).
    expect(wrapper.find('[data-testid="documents-offline-hint"]').exists()).toBe(false)
    // Brak banera błędu: migawka zastępuje komunikat o błędzie.
    expect(wrapper.find('.bg-warning').exists()).toBe(false)
  })

  it('NEGATYWNY: błąd API bez zapisanych dokumentów pokazuje błąd bez oznaczenia offline', async () => {
    repos.documents.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).toContain('Brak sieci')
    expect(wrapper.find('[data-testid="documents-offline-hint"]').exists()).toBe(false)
  })

  it('Cordova: podgląd nie osadza iframe, „Otwórz PDF” prowadzi do publicznego adresu', async () => {
    vi.stubEnv('VITE_PUBLIC_APP_URL', 'https://example.org')
    ;(window as MutableWindow).cordova = {}
    repos.documents.list.mockResolvedValue({ ok: true, data: [pdf] })

    const wrapper = await mountDocumentsView()
    await wrapper.get('[data-testid="document-preview"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('iframe')).toBeNull()
    const link = document.body.querySelector('[data-testid="document-open-pdf"]')
    expect(link?.getAttribute('href')).toBe('https://example.org/documents/regulamin.pdf')
    expect(link?.getAttribute('href')).not.toContain('localhost')
    wrapper.unmount()
  })

  it('Cordova bez publicznego originu: czytelny komunikat zamiast martwego linku', async () => {
    ;(window as MutableWindow).cordova = {}
    repos.documents.list.mockResolvedValue({ ok: true, data: [pdf] })

    const wrapper = await mountDocumentsView()
    await wrapper.get('[data-testid="document-preview"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="document-open-pdf"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="document-unavailable"]')?.textContent).toContain(
      'publicznego adresu',
    )
    wrapper.unmount()
  })

  it('renderuje obrazy (png/jpg), nagrania audio/wideo, pliki docx/doc oraz linki zewnętrzne', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd-docx',
          pilgrimage: 'p1',
          name: 'Lista rzeczy DOCX',
          fileUrl: 'https://example.com/lista.docx',
          isPublished: true,
        },
        {
          id: 'd-img',
          pilgrimage: 'p1',
          name: 'Mapa obozowiska PNG',
          fileUrl: 'https://example.com/oboz.png',
          isPublished: true,
        },
        {
          id: 'd-audio',
          pilgrimage: 'p1',
          name: 'Konferencja MP3',
          fileUrl: 'https://example.com/konferencja.mp3',
          isPublished: true,
        },
        {
          id: 'd-video',
          pilgrimage: 'p1',
          name: 'Instruktaż MP4',
          fileUrl: 'https://example.com/instruktaz.mp4',
          isPublished: true,
        },
        {
          id: 'd-link',
          pilgrimage: 'p1',
          name: 'Strona organizatora',
          fileUrl: 'https://example.org/informacje',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()
    expect(wrapper.find('[data-testid="document-image-thumb"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="document-audio-player"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="document-video-player"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="document-open-link"]').attributes('href')).toBe(
      'https://example.org/informacje',
    )
    expect(wrapper.find('a[href="https://example.com/lista.docx"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('nie renderuje SVG jako podglądu obrazu (XSS) ani nie dubluje pobierania dla linków WWW', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd-svg',
          pilgrimage: 'p1',
          name: 'Ikona wektorowa SVG',
          fileUrl: 'https://example.com/ikona.svg',
          isPublished: true,
        },
        {
          id: 'd-ext',
          pilgrimage: 'p1',
          name: 'Portal pielgrzymki',
          fileUrl: 'https://example.org/portal',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()

    expect(wrapper.find('[data-testid="document-image-thumb"]').exists()).toBe(false)
    expect(
      wrapper.find('a[href="https://example.org/portal"][data-testid="document-open-link"]').exists(),
    ).toBe(true)
    expect(wrapper.findAll('a[href="https://example.org/portal"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('udane pobranie automatycznie zapisuje dokumenty lokalnie i działa offline po błędzie sieci', async () => {
    repos.documents.list.mockResolvedValueOnce({ ok: true, data: [pdf] })
    const first = await mountDocumentsView()
    expect(first.text()).toContain('Regulamin')
    first.unmount()

    repos.documents.list.mockResolvedValueOnce({
      ok: false,
      error: { message: 'Brak sieci', retryable: true },
    })
    const offline = await mountDocumentsView()
    expect(offline.text()).toContain('Regulamin')
    expect(offline.find('[data-testid="documents-offline-hint"]').exists()).toBe(false)
    offline.unmount()
  })

  it('NEGATYWNY: odpowiedź po wylogowaniu nie zapisuje dokumentów w migawce', async () => {
    let resolveList!: (value: unknown) => void
    repos.documents.list.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve
      }),
    )
    await mountDocumentsView()

    sessionState.isAuthenticated = false
    resolveList({ ok: true, data: [pdf] })
    await flushPromises()

    expect(useOfflineStore().documents).toEqual([])
  })

  it('NEGATYWNY: błąd nieprzejściowy (403) nie pokazuje migawki dokumentów', async () => {
    seedSnapshot([pdf])
    expect(useOfflineStore().documentsFor('p1')).toHaveLength(1)
    repos.documents.list.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Brak uprawnień do dokumentów.', retryable: false },
    })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).toContain('Brak uprawnień do dokumentów.')
    expect(wrapper.text()).not.toContain('Regulamin')
    expect(wrapper.find('[data-testid="documents-offline-hint"]').exists()).toBe(false)
  })

  it('NEGATYWNY: migawka dokumentów innej pielgrzymki nie jest pokazywana przy błędzie sieci', async () => {
    seedSnapshot([{ ...pdf, id: 'd-obcy', pilgrimage: 'p2', name: 'Dokument innej pielgrzymki' }])
    expect(useOfflineStore().documentsFor('p2')).toHaveLength(1)
    repos.documents.list.mockResolvedValue({ ok: false, error: { message: 'Brak sieci', retryable: true } })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).not.toContain('Dokument innej pielgrzymki')
    expect(wrapper.find('[data-testid="documents-offline-hint"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Brak sieci')
  })

  it('udany odczyt zastępuje migawkę poprzedniej pielgrzymki (dane osobowe nie gromadzą się)', async () => {
    seedSnapshot([{ ...pdf, id: 'd-obcy', pilgrimage: 'p2', name: 'Dokument innej pielgrzymki' }])
    repos.documents.list.mockResolvedValue({ ok: true, data: [pdf] })

    await mountDocumentsView()

    expect(useOfflineStore().documentsFor('p2')).toEqual([])
    expect(
      useOfflineStore()
        .documentsFor('p1')
        .map((doc) => doc.id),
    ).toEqual(['d1'])
  })

  it('NEGATYWNY: odpowiedź poprzedniej pielgrzymki nie nadpisuje dokumentów po przełączeniu', async () => {
    let resolveFirst!: (value: unknown) => void
    repos.documents.list.mockImplementation((id: string) =>
      id === 'p1'
        ? new Promise((resolve) => {
            resolveFirst = resolve
          })
        : Promise.resolve({
            ok: true,
            data: [{ ...pdf, id: 'd-druga', pilgrimage: 'p2', name: 'Dokument drugiej' }],
          }),
    )

    const wrapper = await mountDocumentsView()
    pilgrimageState.id = 'p2'
    await flushPromises()
    resolveFirst({ ok: true, data: [pdf] })
    await flushPromises()

    expect(wrapper.text()).toContain('Dokument drugiej')
    expect(wrapper.text()).not.toContain('Regulamin')
    expect(useOfflineStore().documentsFor('p1')).toEqual([])
    expect(
      useOfflineStore()
        .documentsFor('p2')
        .map((doc) => doc.id),
    ).toEqual(['d-druga'])
  })

  it('podpisuje chroniony plik ze storage tokenem plików, nie tokenem sesji', async () => {
    vi.stubEnv('VITE_PB_URL', 'http://pb.test')
    try {
      repos.documents.list.mockResolvedValue({
        ok: true,
        data: [
          {
            id: 'd-stored',
            pilgrimage: 'p1',
            name: 'Regulamin PDF',
            description: 'Zasady',
            file: 'regulamin.pdf',
            isPublished: true,
          },
        ],
      })

      const wrapper = await mountDocumentsView()
      const links = wrapper.findAll('a[href*="/api/files/pilgrimage_documents/d-stored/regulamin.pdf"]')
      expect(links.length).toBeGreaterThan(0)
      const href = String(links[0]?.attributes('href') ?? '')
      expect(href).toContain('?token=file-tok-123')
      expect(href).not.toContain('session-jwt-must-not-be-used')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
