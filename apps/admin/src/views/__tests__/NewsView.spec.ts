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
  QSelect,
  QSeparator,
  QTable,
  QTd,
  Quasar,
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import NewsView from '../NewsView.vue'

type GridStore = { flag: boolean }

const gridStore = vi.hoisted(() => {
  const g = globalThis as unknown as { __newsGridStore?: GridStore }
  g.__newsGridStore = { flag: false }
  return { store: g.__newsGridStore }
})

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', async () => {
  const { ref } = await import('vue')
  const g = globalThis as unknown as { __newsGrid?: { value: boolean } }
  g.__newsGrid = g.__newsGrid ?? ref(false)
  const isGrid = g.__newsGrid
  return {
    useResponsiveTable: () => ({
      rowsPerPage: { value: 25 },
      rowsPerPageOptions: [25],
      isGrid,
    }),
  }
})

const setGrid = async (value: boolean): Promise<void> => {
  const g = globalThis as unknown as { __newsGrid?: { value: boolean } }
  if (!g.__newsGrid) throw new Error('grid ref niegotowy')
  g.__newsGrid.value = value
  gridStore.store.flag = value
  await nextTick()
}

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: { repos: null as unknown, canEdit: true, isStaff: true },
  contextState: {
    available: [
      { id: 'p1', name: 'Pielgrzymka A' },
      { id: 'p2', name: 'Pielgrzymka B' },
    ],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A', chatDisabled: false },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    news: { listPage: vi.fn(), remove: vi.fn(), update: vi.fn(), create: vi.fn() },
    groups: { list: vi.fn() },
  },
}))

sessionState.repos = repos
repos.groups.list.mockResolvedValue({ ok: true, data: [] })

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv: vi.fn(async () => true) }
})

vi.mock('@/stores/adminSession', () => ({
  adminClient: {
    authToken: 'session-jwt-must-not-be-used',
    ensureFileToken: vi.fn(async () => 'file-tok-123'),
  },
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

const newsItem = (id: string, title: string, authorName?: string) => ({
  id,
  pilgrimage: 'p1',
  title,
  body: `Treść ${title}`,
  isPublished: true,
  publishedAt: '2026-05-01',
  groups: [],
  ...(authorName ? { authorName } : {}),
})

async function mountNews() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/admin/:id/news', name: 'admin-news', component: NewsView }],
  })
  await router.push('/admin/p1/news')
  await router.isReady()
  const wrapper = mount(NewsView, {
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
        QSelect,
        QSeparator,
        QTable,
        QTd,
        BulkActionsBar,
        MoveDialog,
      },
      stubs: { NewsFormDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('NewsView - multi-select jak w Uczestnikach', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.news.listPage.mockReset()
    repos.news.remove.mockReset()
    repos.news.update.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()
    repos.news.remove.mockResolvedValue({ ok: true })
    repos.news.update.mockImplementation(async (id: string) => ({
      ok: true,
      data: newsItem(id, `Ogłoszenie ${id}`),
    }))
    repos.news.listPage.mockResolvedValue({
      ok: true,
      data: { items: [newsItem('n1', 'Ogłoszenie A'), newsItem('n2', 'Ogłoszenie B')] },
    })
  })

  it('tabela używa selection multiple z v-model:selected', async () => {
    await setGrid(false)
    const wrapper = await mountNews()

    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze i odznacza', async () => {
    await setGrid(true)
    const wrapper = await mountNews()

    const selectAll = wrapper.get('[data-testid="admin-news-select-all"]')
    expect(selectAll.text()).toContain(String(i18n.global.t('common.selectAll')))

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(false)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('przeładowanie listy resetuje zaznaczenie', async () => {
    await setGrid(true)
    const wrapper = await mountNews()

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    repos.news.listPage.mockResolvedValueOnce({
      ok: true,
      data: { items: [newsItem('n1', 'Ogłoszenie A')] },
    })
    await wrapper.findComponent({ name: 'NewsFormDialog' }).vm.$emit('saved')
    await flushPromises()

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('kolumna pokazuje autora wpisu, brak autora to myślnik', async () => {
    await setGrid(false)
    repos.news.listPage.mockResolvedValueOnce({
      ok: true,
      data: {
        items: [newsItem('n1', 'Ogłoszenie A', 'Anna Admin'), newsItem('n2', 'Ogłoszenie B')],
      },
    })
    const wrapper = await mountNews()
    const html = wrapper.find('[data-testid="admin-news-list"]').html()
    expect(html).toContain('Anna Admin')
    expect(html).toContain('—')
    wrapper.unmount()
  })

  it('karta w grid ma checkbox 44x44 (slot select)', async () => {
    await setGrid(true)
    const wrapper = await mountNews()

    expect(wrapper.findAllComponents(ResponsiveTableCard)).toHaveLength(2)
    const boxes = wrapper.findAllComponents(QCheckbox)
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    const cardBoxStyle = boxes[1]!.attributes('style') ?? ''
    expect(cardBoxStyle).toContain('44px')
  })

  it('desktopowe akcje mają podpisy (te same klucze co mobile)', async () => {
    await setGrid(false)
    const wrapper = await mountNews()

    const editLabel = String(i18n.global.t('common.edit'))
    const deleteLabel = String(i18n.global.t('common.delete'))
    const tableBtns = wrapper
      .findComponent(QTable)
      .findAllComponents(QBtn)
      .filter((b) => b.props('icon') === 'mdi-pencil' || b.props('icon') === 'mdi-delete')
    expect(tableBtns.filter((b) => b.props('label') === editLabel)).toHaveLength(2)
    expect(tableBtns.filter((b) => b.props('label') === deleteLabel)).toHaveLength(2)
  })
})

describe('NewsView - pasek akcji zbiorczych', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await selectAllLoaded()
    const table = wrapper.find('[data-testid="admin-news-list"]')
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

  const bodyBtn = (testid: string): HTMLElement => {
    const el = document.body.querySelector(`[data-testid="${testid}"]`)
    if (!el) throw new Error(`brak [data-testid="${testid}"]`)
    return el as HTMLElement
  }

  async function selectAllLoaded() {
    await setGrid(true)
    const wrapper = await mountNews()
    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(true)
    return wrapper
  }

  it('pasek pokazuje liczbę i wymaga potwierdzenia przed usunięciem', async () => {
    const wrapper = await selectAllLoaded()

    const bar = wrapper.find('[data-testid="bulk-bar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('2')

    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    expect(repos.news.remove).not.toHaveBeenCalled()

    expect(document.body.querySelector('[data-testid="admin-news-bulk-delete"]')?.textContent).toContain('2')
    bodyBtn('admin-news-bulk-delete-confirm').click()
    await flushPromises()

    expect(repos.news.remove).toHaveBeenCalledTimes(2)
    expect(repos.news.remove).toHaveBeenCalledWith('n1')
    expect(repos.news.remove).toHaveBeenCalledWith('n2')
    expect(repos.news.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })

  it('przenoszenie zapisuje docelową pielgrzymkę dla każdego rekordu', async () => {
    const wrapper = await selectAllLoaded()

    await wrapper.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="move-dialog"]')?.textContent).toContain('2')
    await wrapper.findComponent(MoveDialog).findComponent(QSelect).setValue('p2')
    bodyBtn('move-save').click()
    await flushPromises()

    expect(repos.news.update).toHaveBeenCalledTimes(2)
    expect(repos.news.update).toHaveBeenCalledWith('n1', { pilgrimage: 'p2' })
    expect(repos.news.update).toHaveBeenCalledWith('n2', { pilgrimage: 'p2' })
    expect(repos.news.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })

  it('publikacja ustawia isPublished po potwierdzeniu z liczbą', async () => {
    const wrapper = await selectAllLoaded()

    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    expect(repos.news.update).not.toHaveBeenCalled()

    expect(document.body.querySelector('[data-testid="admin-news-bulk-publish"]')?.textContent).toContain('2')
    bodyBtn('admin-news-bulk-publish-confirm').click()
    await flushPromises()

    expect(repos.news.update).toHaveBeenCalledTimes(2)
    expect(repos.news.update).toHaveBeenCalledWith('n1', { isPublished: true })
    expect(repos.news.update).toHaveBeenCalledWith('n2', { isPublished: true })
    expect(repos.news.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })

  it('błąd cząstkowy: reload i czyszczenie zaznaczenia', async () => {
    const wrapper = await selectAllLoaded()
    repos.news.update.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })

    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-news-bulk-publish-confirm').click()
    await flushPromises()

    expect(repos.news.update).toHaveBeenCalledTimes(2)
    expect(repos.news.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('NewsView - import CSV', () => {
  const goodRow = {
    title: 'Zmiana godziny wyjazdu',
    body: 'Wyjazd o 6:00 rano spod kościoła.',
    excerpt: 'Wyjazd o 6:00',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.news.listPage.mockReset()
    repos.news.create.mockReset()
    repos.news.listPage.mockResolvedValue({ ok: true, data: { items: [] } })
    repos.news.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountNews()
    await wrapper.find('[data-testid="admin-news-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['title', 'body', 'excerpt', 'groups'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountNews()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.title).toBe('tekst')
    expect(byKey.body).toBe('tekst')
    expect(byKey.excerpt).toBe('tekst')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountNews()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ title: '', body: '', excerpt: '' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountNews()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.news.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.news.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'p1',
        title: 'Zmiana godziny wyjazdu',
        isPublished: false,
      }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.news.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})

describe('NewsView - eksport CSV', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(Notify.create).mockClear()
    repos.news.listPage.mockReset()
    repos.news.create.mockReset()
    repos.news.listPage.mockResolvedValue({
      ok: true,
      data: { items: [newsItem('n1', 'Ogłoszenie A')] },
    })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    await setGrid(false)
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountNews()

    await wrapper.find('[data-testid="admin-news-export"]').trigger('click')
    await flushPromises()

    expect(repos.news.listPage).toHaveBeenCalledWith('p1', expect.objectContaining({ page: 1, perPage: 500 }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^ogloszenia-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(4)
    expect(csv).toContain('Ogłoszenie A')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    await setGrid(false)
    const wrapper = await mountNews()
    repos.news.listPage.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-news-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('NewsView - ogłaszanie na czacie', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    contextState.active.chatDisabled = false
    repos.news.listPage.mockReset()
    repos.news.listPage.mockResolvedValue({
      ok: true,
      data: { items: [newsItem('n1', 'Ogłoszenie A')] },
    })
  })

  afterEach(() => {
    contextState.active.chatDisabled = false
  })

  it('przy wyłączonym czacie pielgrzymki ukrywa oba przyciski ogłoszenia', async () => {
    contextState.active.chatDisabled = true
    await setGrid(false)
    const desktop = await mountNews()
    expect(desktop.findAll('[data-testid="admin-news-announce"]')).toHaveLength(0)
    desktop.unmount()

    await setGrid(true)
    const grid = await mountNews()
    expect(grid.findAll('[data-testid="admin-news-announce"]')).toHaveLength(0)
    grid.unmount()
  })

  it('przy włączonym czacie pokazuje przycisk ogłoszenia', async () => {
    await setGrid(false)
    const wrapper = await mountNews()

    expect(wrapper.findAll('[data-testid="admin-news-announce"]').length).toBeGreaterThan(0)
    wrapper.unmount()
  })
})

describe('NewsView - podgląd załącznika z tokenem', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubEnv('VITE_PB_URL', 'http://pb.test')
    repos.news.listPage.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    document.body.innerHTML = ''
  })

  it('wykrywa obrazek i PDF w załączniku mimo ?token= w URL', async () => {
    await setGrid(false)
    repos.news.listPage.mockResolvedValueOnce({
      ok: true,
      data: {
        items: [
          { ...newsItem('n-img', 'Zdjęcie'), file: 'foto.png' },
          { ...newsItem('n-pdf', 'Dokument PDF'), file: 'plan.pdf' },
        ],
      },
    })
    const wrapper = await mountNews()
    const previewBtns = wrapper.findAll('[data-testid="admin-news-preview"]')

    await previewBtns[0]!.trigger('click')
    await flushPromises()
    const img = document.body.querySelector('img[alt="Załącznik"]') as HTMLImageElement | null
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toContain('/foto.png?token=file-tok-123')

    await previewBtns[1]!.trigger('click')
    await flushPromises()
    const iframe = document.body.querySelector(
      'iframe[title="Podgląd załącznika PDF"]',
    ) as HTMLIFrameElement | null
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('src')).toContain('/plan.pdf?token=file-tok-123')
    wrapper.unmount()
  })
})
