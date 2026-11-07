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
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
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
    news: { listPage: vi.fn(), remove: vi.fn(), update: vi.fn() },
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

const newsItem = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  title,
  body: `Treść ${title}`,
  isPublished: true,
  publishedAt: '2026-05-01',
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
