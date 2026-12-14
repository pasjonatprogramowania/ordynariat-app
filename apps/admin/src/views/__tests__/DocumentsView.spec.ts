import { flushPromises, mount } from '@vue/test-utils'
import {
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
import DocumentsView from '../DocumentsView.vue'

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', async () => {
  const { ref } = await import('vue')
  const g = globalThis as unknown as { __docsGrid?: { value: boolean } }
  g.__docsGrid = g.__docsGrid ?? ref(false)
  const isGrid = g.__docsGrid
  return {
    useResponsiveTable: () => ({
      rowsPerPage: { value: 25 },
      rowsPerPageOptions: [25],
      isGrid,
    }),
  }
})

const setGrid = async (value: boolean): Promise<void> => {
  const g = globalThis as unknown as { __docsGrid?: { value: boolean } }
  if (!g.__docsGrid) throw new Error('grid ref niegotowy')
  g.__docsGrid.value = value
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
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    documents: { listPage: vi.fn(), remove: vi.fn(), update: vi.fn(), create: vi.fn() },
  },
}))

sessionState.repos = repos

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

const docItem = (id: string, name: string) => ({
  id,
  pilgrimage: 'p1',
  name,
  description: `Opis ${name}`,
  fileUrl: 'https://example.com/plik.pdf',
  isPublished: true,
})

async function mountDocuments() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/admin/:id/docs', name: 'admin-docs', component: DocumentsView }],
  })
  await router.push('/admin/p1/docs')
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
      stubs: { DocumentFormDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('DocumentsView - multi-select jak w Uczestnikach', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.documents.listPage.mockReset()
    repos.documents.remove.mockReset()
    repos.documents.update.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()
    repos.documents.remove.mockResolvedValue({ ok: true })
    repos.documents.update.mockImplementation(async (id: string) => ({
      ok: true,
      data: docItem(id, `Dokument ${id}`),
    }))
    repos.documents.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [docItem('d1', 'Regulamin'), docItem('d2', 'Program')],
        totalItems: 2,
        page: 1,
      },
    })
  })

  it('tabela używa selection multiple z v-model:selected', async () => {
    await setGrid(false)
    const wrapper = await mountDocuments()

    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze i odznacza', async () => {
    await setGrid(true)
    const wrapper = await mountDocuments()

    const selectAll = wrapper.get('[data-testid="admin-documents-select-all"]')
    expect(selectAll.text()).toContain(String(i18n.global.t('common.selectAll')))

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(false)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('przeładowanie listy resetuje zaznaczenie', async () => {
    await setGrid(true)
    const wrapper = await mountDocuments()

    await wrapper.findAllComponents(QCheckbox)[0]!.setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    repos.documents.listPage.mockResolvedValueOnce({
      ok: true,
      data: { items: [docItem('d1', 'Regulamin')], totalItems: 1, page: 1 },
    })
    await wrapper.findComponent({ name: 'DocumentFormDialog' }).vm.$emit('saved')
    await flushPromises()

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('karta w grid ma checkbox 44x44 (slot select)', async () => {
    await setGrid(true)
    const wrapper = await mountDocuments()

    expect(wrapper.findAllComponents(ResponsiveTableCard)).toHaveLength(2)
    const boxes = wrapper.findAllComponents(QCheckbox)
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    const cardBoxStyle = boxes[1]!.attributes('style') ?? ''
    expect(cardBoxStyle).toContain('44px')
  })

  it('desktopowe akcje mają podpisy (te same klucze co mobile)', async () => {
    await setGrid(false)
    const wrapper = await mountDocuments()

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

describe('DocumentsView - pasek akcji zbiorczych', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await selectAllLoaded()
    const table = wrapper.find('[data-testid="admin-documents-list"]')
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
    const wrapper = await mountDocuments()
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
    expect(repos.documents.remove).not.toHaveBeenCalled()

    expect(document.body.querySelector('[data-testid="admin-documents-bulk-delete"]')?.textContent).toContain(
      '2',
    )
    bodyBtn('admin-documents-bulk-delete-confirm').click()
    await flushPromises()

    expect(repos.documents.remove).toHaveBeenCalledTimes(2)
    expect(repos.documents.remove).toHaveBeenCalledWith('d1')
    expect(repos.documents.remove).toHaveBeenCalledWith('d2')
    expect(repos.documents.listPage).toHaveBeenCalledTimes(2)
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

    expect(repos.documents.update).toHaveBeenCalledTimes(2)
    expect(repos.documents.update).toHaveBeenCalledWith('d1', { pilgrimage: 'p2' })
    expect(repos.documents.update).toHaveBeenCalledWith('d2', { pilgrimage: 'p2' })
    expect(repos.documents.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })

  it('publikacja ustawia isPublished po potwierdzeniu z liczbą', async () => {
    const wrapper = await selectAllLoaded()

    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    expect(repos.documents.update).not.toHaveBeenCalled()

    expect(
      document.body.querySelector('[data-testid="admin-documents-bulk-publish"]')?.textContent,
    ).toContain('2')
    bodyBtn('admin-documents-bulk-publish-confirm').click()
    await flushPromises()

    expect(repos.documents.update).toHaveBeenCalledTimes(2)
    expect(repos.documents.update).toHaveBeenCalledWith('d1', { isPublished: true })
    expect(repos.documents.update).toHaveBeenCalledWith('d2', { isPublished: true })
    expect(repos.documents.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })

  it('błąd cząstkowy: reload i czyszczenie zaznaczenia', async () => {
    const wrapper = await selectAllLoaded()
    repos.documents.update.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })

    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-documents-bulk-publish-confirm').click()
    await flushPromises()

    expect(repos.documents.update).toHaveBeenCalledTimes(2)
    expect(repos.documents.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('DocumentsView - import CSV', () => {
  const goodRow = {
    name: 'Regulamin',
    description: 'Zasady uczestnictwa',
    fileUrl: 'https://example.com/regulamin.pdf',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.documents.listPage.mockReset()
    repos.documents.create.mockReset()
    repos.documents.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    repos.documents.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountDocuments()
    await wrapper.find('[data-testid="admin-documents-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['name', 'description', 'fileUrl'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountDocuments()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.name).toBe('tekst')
    expect(byKey.fileUrl).toBe('link http(s)://… albo /…')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountDocuments()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ name: '', description: '', fileUrl: 'nie-link' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountDocuments()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.documents.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.documents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'p1',
        name: 'Regulamin',
        fileUrl: 'https://example.com/regulamin.pdf',
        isPublished: false,
      }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.documents.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})

describe('DocumentsView - eksport CSV', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(Notify.create).mockClear()
    repos.documents.listPage.mockReset()
    repos.documents.create.mockReset()
    repos.documents.listPage.mockResolvedValue({
      ok: true,
      data: { items: [docItem('d1', 'Regulamin')], totalItems: 1, page: 1 },
    })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    await setGrid(false)
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountDocuments()

    await wrapper.find('[data-testid="admin-documents-export"]').trigger('click')
    await flushPromises()

    expect(repos.documents.listPage).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ page: 1, perPage: 500 }),
    )
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^dokumenty-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(3)
    expect(csv).toContain('Regulamin')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    await setGrid(false)
    const wrapper = await mountDocuments()
    repos.documents.listPage.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-documents-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('pokazuje czytelną etykietę Tak / Nie w kolumnie Widoczny dla pielgrzymów', async () => {
    await setGrid(false)
    repos.documents.listPage.mockResolvedValueOnce({
      ok: true,
      data: {
        items: [
          { ...docItem('d1', 'Opublikowany'), isPublished: true },
          { ...docItem('d2', 'Szkic'), isPublished: false },
        ],
        totalItems: 2,
        page: 1,
      },
    })
    const wrapper = await mountDocuments()

    expect(wrapper.text()).toContain(String(i18n.global.t('common.yes')))
    expect(wrapper.text()).toContain(String(i18n.global.t('common.no')))
    wrapper.unmount()
  })

  it('opiekun (canCreate=true, canEdit=false) może otworzyć formularz nowego dokumentu', async () => {
    await setGrid(false)
    sessionState.canEdit = false
    sessionState.isStaff = true
    try {
      const wrapper = await mountDocuments()
      await wrapper.find('[data-testid="admin-documents-create"]').trigger('click')
      await flushPromises()
      const dialog = wrapper.findComponent({ name: 'DocumentFormDialog' })
      expect(dialog.exists()).toBe(true)
      expect(dialog.props('modelValue')).toBe(true)
      wrapper.unmount()
    } finally {
      sessionState.canEdit = true
    }
  })
})
