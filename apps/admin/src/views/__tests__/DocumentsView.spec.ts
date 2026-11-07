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
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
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
  sessionState: { repos: null as unknown },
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
    documents: { list: vi.fn(), remove: vi.fn(), update: vi.fn() },
  },
}))

sessionState.repos = repos

vi.mock('@/stores/adminSession', () => ({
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
    repos.documents.list.mockReset()
    repos.documents.remove.mockReset()
    repos.documents.update.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()
    repos.documents.remove.mockResolvedValue({ ok: true })
    repos.documents.update.mockImplementation(async (id: string) => ({
      ok: true,
      data: docItem(id, `Dokument ${id}`),
    }))
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [docItem('d1', 'Regulamin'), docItem('d2', 'Program')],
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

    repos.documents.list.mockResolvedValueOnce({ ok: true, data: [docItem('d1', 'Regulamin')] })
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
    expect(repos.documents.list).toHaveBeenCalledTimes(2)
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
    expect(repos.documents.list).toHaveBeenCalledTimes(2)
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
    expect(repos.documents.list).toHaveBeenCalledTimes(2)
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
    expect(repos.documents.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    wrapper.unmount()
  })
})
