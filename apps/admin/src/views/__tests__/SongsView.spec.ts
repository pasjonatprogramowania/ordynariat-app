import { flushPromises, mount } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QSelect,
  QTable,
  QTd,
  QToggle,
  QTooltip,
  Quasar,
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import MoveDialog from '@/components/MoveDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import SongsView from '../SongsView.vue'

const { sessionState, contextState, repos, gridFlag } = vi.hoisted(() => ({
  sessionState: { repos: null as unknown, canEdit: true, isStaff: true },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    songs: { page: vi.fn(), categories: vi.fn(), update: vi.fn(), remove: vi.fn(), create: vi.fn() },
  },
  gridFlag: { value: false },
}))

vi.mock('@/composables/useResponsiveTable', () => ({
  ROWS_PER_PAGE_OPTIONS: [10, 25, 50, 100],
  defaultRowsPerPage: () => 10,
  // Zwykły boolean odczytany w chwili wywołania (flaga nie zmienia się po mouncie).
  // Obiekt `{ value }` nie unwrapuje się w template i dawałby zawsze truthy `:grid`.
  useResponsiveTable: () => ({
    rowsPerPage: { value: 10 },
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: gridFlag.value,
  }),
}))

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv: vi.fn(async () => true) }
})

sessionState.repos = repos

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

const song = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  slug: id,
  title,
  category: 'Maryjne',
  lines: [{ text: 'la la', chords: '' }],
  isPublished: true,
})

async function mountSongs() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/piesni', name: 'admin-songs', component: SongsView }],
  })
  await router.push('/piesni')
  await router.isReady()
  const wrapper = mount(SongsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QInput,
        QSelect,
        QTable,
        QTd,
        QToggle,
        QTooltip,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('SongsView - serwerowa paginacja', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Maryjne'] })
    repos.songs.page.mockImplementation(
      async (_id: string, options: { page: number; perPage: number; search?: string }) => ({
        ok: true,
        data: {
          items: [options.search ? song('s2600', 'Barka daleko') : song('s1', 'Barka')],
          page: options.page,
          perPage: options.perPage,
          totalItems: 2607,
          totalPages: 53,
        },
      }),
    )
  })

  it('pobiera pierwszą stronę z licznikiem wszystkich rekordów', async () => {
    await mountSongs()

    expect(repos.songs.page).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ page: 1, perPage: expect.any(Number) }),
    )
  })

  it('zmiana strony i sortowania idzie do serwera', async () => {
    const wrapper = await mountSongs()

    wrapper.findComponent(QTable).vm.$emit('request', {
      pagination: { page: 2, rowsPerPage: 25, sortBy: 'title', descending: false },
    })
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith(
      'p1',
      expect.objectContaining({ page: 2, perPage: 25, sort: 'title' }),
    )
  })

  it('tabela nie jest w trybie grid na desktopie (karty tylko na mobile)', async () => {
    const wrapper = await mountSongs()

    expect(wrapper.findComponent(QTable).props('grid')).toBe(false)
  })

  it('szukanie idzie do serwera i pokazuje rekord spoza pierwszej strony', async () => {
    const wrapper = await mountSongs()

    await wrapper.get('input[data-testid="admin-songs-search"]').setValue('Barka daleko')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await flushPromises()

    expect(repos.songs.page).toHaveBeenLastCalledWith(
      'p1',
      expect.objectContaining({ page: 1, search: 'Barka daleko' }),
    )
    expect(wrapper.text()).toContain('Barka daleko')
  })
})

async function setSelectAllSongs(
  wrapper: Awaited<ReturnType<typeof mountSongs>>,
  value: boolean,
): Promise<void> {
  const box = wrapper
    .findAllComponents(QCheckbox)
    .find((b) => b.attributes('data-testid') === 'admin-songs-select-all')
  if (!box) throw new Error('brak select-all')
  box.vm.$emit('update:model-value', value)
  await flushPromises()
  await wrapper.vm.$nextTick()
}

describe('SongsView - multi-select jak w Uczestnikach + podpisy desktop', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    gridFlag.value = false
    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Maryjne'] })
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: {
        items: [song('s1', 'Barka'), song('s2', 'Abba')],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
  })

  it('tabela ma włączony multi-select (selection=multiple)', async () => {
    const wrapper = await mountSongs()

    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all w trybie grid zaznacza wszystkie załadowane wiersze', async () => {
    gridFlag.value = true
    const wrapper = await mountSongs()
    const selectAll = wrapper.find('[data-testid="admin-songs-select-all"]')

    expect(selectAll.exists()).toBe(true)
    await setSelectAllSongs(wrapper, true)
    await flushPromises()

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('select-all odznaczone czyści zaznaczenie', async () => {
    gridFlag.value = true
    const wrapper = await mountSongs()

    await setSelectAllSongs(wrapper, true)
    await setSelectAllSongs(wrapper, false)

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('przeładowanie listy resetuje zaznaczenie', async () => {
    gridFlag.value = true
    const wrapper = await mountSongs()

    await setSelectAllSongs(wrapper, true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    wrapper.findComponent(QTable).vm.$emit('request', {
      pagination: { page: 2, rowsPerPage: 10, sortBy: '', descending: false },
    })
    await flushPromises()

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('karta w trybie grid ma checkbox 44x44 (dotyk)', async () => {
    gridFlag.value = true
    const wrapper = await mountSongs()
    const boxes = wrapper.findAllComponents(QCheckbox)

    // select-all + po jednym checkboxie na kartę
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    expect(wrapper.html()).toContain('44px')
  })

  it('akcje desktop mają podpisy tekstowe (Edytuj / Publikuj / Usuń)', async () => {
    gridFlag.value = false
    const wrapper = await mountSongs()
    const labels = wrapper
      .findAllComponents(QBtn)
      .map((b) => String(b.props('label') ?? ''))
      .filter(Boolean)

    expect(labels).toContain('Edytuj')
    expect(labels).toContain('Usuń')
    expect(labels.some((l) => l === 'Opublikuj' || l === 'Wycofaj')).toBe(true)
  })
})

describe('SongsView - akcje zbiorcze z potwierdzeniem', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await selectAllSongs()
    const table = wrapper.find('[data-testid="admin-songs-list"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const bulk = wrapper.find('[data-testid="bulk-bar"]')
    expect(bulk.exists()).toBe(true)
    expect(bulk.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    wrapper.unmount()
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    gridFlag.value = true
    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    repos.songs.update.mockReset()
    repos.songs.remove.mockReset()
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Maryjne'] })
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: {
        items: [song('s1', 'Barka'), song('s2', 'Abba')],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
    repos.songs.update.mockImplementation(async (id: string) => ({ ok: true, data: song(id, 'Barka') }))
    repos.songs.remove.mockResolvedValue({ ok: true, data: undefined })
  })

  async function selectAllSongs() {
    const wrapper = await mountSongs()
    await setSelectAllSongs(wrapper, true)
    return wrapper
  }

  async function bodyClick(testid: string): Promise<void> {
    await flushPromises()
    const el = document.body.querySelector(`[data-testid="${testid}"]`) as HTMLElement | null
    if (!el) throw new Error(`brak [data-testid="${testid}"]`)
    el.click()
    await flushPromises()
  }

  it('bulk delete pyta o potwierdzenie z liczbą i usuwa pętlą', async () => {
    const wrapper = await selectAllSongs()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(true)

    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()

    expect(repos.songs.remove).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="bulk-delete-dialog"]')?.textContent).toContain('2')

    await bodyClick('bulk-delete-confirm')

    expect(repos.songs.remove).toHaveBeenCalledTimes(2)
    expect(repos.songs.remove).toHaveBeenCalledWith('s1')
    expect(repos.songs.remove).toHaveBeenCalledWith('s2')
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(false)
  })

  it('anulowanie bulk delete nie usuwa niczego', async () => {
    const wrapper = await selectAllSongs()

    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    await bodyClick('bulk-delete-cancel')

    expect(repos.songs.remove).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(true)
  })

  it('bulk publish wycofuje, gdy wszystko opublikowane (pętla bez expectedUpdatedAt)', async () => {
    const wrapper = await selectAllSongs()

    expect(wrapper.find('[data-testid="bulk-publish"]').text()).toContain('Wycofaj')
    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()

    expect(repos.songs.update).not.toHaveBeenCalled()
    await bodyClick('bulk-publish-confirm')

    expect(repos.songs.update).toHaveBeenCalledTimes(2)
    expect(repos.songs.update).toHaveBeenCalledWith('s1', { isPublished: false })
    expect(repos.songs.update).toHaveBeenCalledWith('s2', { isPublished: false })
    for (const call of repos.songs.update.mock.calls) expect(call).toHaveLength(2)
  })

  it('bulk publish publikuje, gdy choć jeden szkic', async () => {
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...song('s1', 'Barka'), isPublished: true },
          { ...song('s2', 'Abba'), isPublished: false },
        ],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
    const wrapper = await selectAllSongs()

    expect(wrapper.find('[data-testid="bulk-publish"]').text()).toContain('Opublikuj')
    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    await bodyClick('bulk-publish-confirm')

    expect(repos.songs.update).toHaveBeenCalledWith('s1', { isPublished: true })
    expect(repos.songs.update).toHaveBeenCalledWith('s2', { isPublished: true })
  })

  it('move save przenosi pętlą do wybranej pielgrzymki', async () => {
    const wrapper = await selectAllSongs()

    await wrapper.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    wrapper.findComponent(MoveDialog).vm.$emit('save', 'p2')
    await flushPromises()

    expect(repos.songs.update).toHaveBeenCalledTimes(2)
    expect(repos.songs.update).toHaveBeenCalledWith('s1', { pilgrimage: 'p2' })
    expect(repos.songs.update).toHaveBeenCalledWith('s2', { pilgrimage: 'p2' })
  })
})

describe('SongsView - import CSV', () => {
  const goodRow = {
    slug: 'barka',
    title: 'Barka',
    category: 'Uwielbienie',
    author: 'Jan Kowalski',
    text: 'Pan kiedyś stanął nad brzegiem',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.songs.page.mockReset()
    repos.songs.create.mockReset()
    repos.songs.categories.mockReset()
    repos.songs.categories.mockResolvedValue({ ok: true, data: [] })
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: { items: [], page: 1, perPage: 10, totalItems: 0, totalPages: 0 },
    })
    repos.songs.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountSongs()
    await wrapper.find('[data-testid="admin-songs-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['slug', 'title', 'category', 'author', 'text'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountSongs()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.slug).toBe('slug (małe litery, myślniki)')
    expect(byKey.title).toBe('tekst')
    expect(byKey.text).toBe('tekst')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountSongs()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ slug: '', title: '', category: '', author: '', text: '' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountSongs()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.songs.page.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.songs.create).toHaveBeenCalledWith(
      expect.objectContaining({ pilgrimage: 'p1', slug: 'barka', title: 'Barka', isPublished: false }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.songs.page.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })

  it('negatywny: duplikat slugu nie nadpisuje (skip z raportem)', async () => {
    repos.songs.create.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'slug zajęty', retryable: false },
    })
    const wrapper = await mountSongs()
    const importRow = wrapper.findComponent(ImportDialog).props('importRow') as (
      row: Record<string, string>,
    ) => Promise<{ ok: boolean; error?: string }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('slug')
    expect(repos.songs.update).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('SongsView - eksport CSV', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(Notify.create).mockClear()
    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    repos.songs.categories.mockResolvedValue({ ok: true, data: [] })
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: { items: [song('s1', 'Barka')], page: 1, perPage: 500, totalItems: 1, totalPages: 1 },
    })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountSongs()

    await wrapper.find('[data-testid="admin-songs-export"]').trigger('click')
    await flushPromises()

    expect(repos.songs.page).toHaveBeenCalledWith('p1', expect.objectContaining({ page: 1, perPage: 500 }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^piesni-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(5)
    expect(csv).toContain('Barka')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    const wrapper = await mountSongs()
    repos.songs.page.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-songs-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('zmiana kolejności pieśni przez ReorderDialog zapisuje spójne sortOrder', async () => {
    repos.songs.page.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...song('s1', 'Barka'), sortOrder: 0, updatedAt: '2026-12-01T00:00:00Z' },
          { ...song('s2', 'Abba Ojcze'), sortOrder: 1, updatedAt: '2026-12-01T00:00:00Z' },
        ],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
    repos.songs.update.mockResolvedValue({ ok: true, data: song('s1', 'Barka') })
    const wrapper = await mountSongs()

    await wrapper.find('[data-testid="admin-songs-reorder-open"]').trigger('click')
    await flushPromises()
    ;(document.body.querySelector('[data-testid="reorder-dialog-up-s2"]') as HTMLElement | null)?.click()
    await flushPromises()
    ;(document.body.querySelector('[data-testid="reorder-dialog-save"]') as HTMLElement | null)?.click()
    await flushPromises()

    expect(repos.songs.update).toHaveBeenCalledWith(
      's2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    expect(repos.songs.update).toHaveBeenCalledWith(
      's1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    wrapper.unmount()
  })
})
