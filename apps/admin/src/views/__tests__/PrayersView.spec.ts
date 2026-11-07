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
  QTooltip,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import MoveDialog from '@/components/MoveDialog.vue'
import PrayersView from '../PrayersView.vue'

const { sessionState, contextState, repos, gridFlag } = vi.hoisted(() => ({
  sessionState: { repos: null as unknown },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    prayers: { page: vi.fn(), categories: vi.fn(), update: vi.fn(), remove: vi.fn() },
  },
  gridFlag: { value: false },
}))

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

vi.mock('@/composables/useResponsiveTable', () => ({
  ROWS_PER_PAGE_OPTIONS: [10, 25, 50, 100],
  defaultRowsPerPage: () => 10,
  useResponsiveTable: () => ({
    rowsPerPage: { value: 10 },
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: gridFlag.value,
  }),
}))

const prayer = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  slug: id,
  title,
  category: 'Poranne',
  body: 'Treść modlitwy',
  isPublished: true,
})

async function mountPrayers() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/modlitwy', name: 'admin-prayers', component: PrayersView }],
  })
  await router.push('/modlitwy')
  await router.isReady()
  const wrapper = mount(PrayersView, {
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
        QTooltip,
      },
    },
  })
  await flushPromises()
  return wrapper
}

async function setSelectAllPrayers(
  wrapper: Awaited<ReturnType<typeof mountPrayers>>,
  value: boolean,
): Promise<void> {
  const box = wrapper
    .findAllComponents(QCheckbox)
    .find((b) => b.attributes('data-testid') === 'admin-prayers-select-all')
  if (!box) throw new Error('brak select-all')
  box.vm.$emit('update:model-value', value)
  await flushPromises()
  await wrapper.vm.$nextTick()
}

describe('PrayersView - multi-select jak w Uczestnikach + podpisy desktop', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    gridFlag.value = false
    repos.prayers.page.mockReset()
    repos.prayers.categories.mockReset()
    repos.prayers.categories.mockResolvedValue({ ok: true, data: ['Poranne'] })
    repos.prayers.page.mockResolvedValue({
      ok: true,
      data: {
        items: [prayer('p1', 'Ojcze nasz'), prayer('p2', 'Zdrowaś')],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
  })

  it('tabela ma włączony multi-select (selection=multiple)', async () => {
    const wrapper = await mountPrayers()

    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all w trybie grid zaznacza wszystkie załadowane wiersze', async () => {
    gridFlag.value = true
    const wrapper = await mountPrayers()
    const selectAll = wrapper.find('[data-testid="admin-prayers-select-all"]')

    expect(selectAll.exists()).toBe(true)
    await setSelectAllPrayers(wrapper, true)
    await flushPromises()

    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('przeładowanie listy resetuje zaznaczenie', async () => {
    gridFlag.value = true
    const wrapper = await mountPrayers()

    await setSelectAllPrayers(wrapper, true)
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
    const wrapper = await mountPrayers()
    const boxes = wrapper.findAllComponents(QCheckbox)

    expect(boxes.length).toBeGreaterThanOrEqual(3)
    expect(wrapper.html()).toContain('44px')
  })

  it('akcje desktop mają podpisy tekstowe (Edytuj / Publikuj / Usuń)', async () => {
    gridFlag.value = false
    const wrapper = await mountPrayers()
    const labels = wrapper
      .findAllComponents(QBtn)
      .map((b) => String(b.props('label') ?? ''))
      .filter(Boolean)

    expect(labels).toContain('Edytuj')
    expect(labels).toContain('Usuń')
    expect(labels.some((l) => l === 'Opublikuj' || l === 'Wycofaj')).toBe(true)
  })
})

describe('PrayersView - akcje zbiorcze z potwierdzeniem', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    gridFlag.value = true
    repos.prayers.page.mockReset()
    repos.prayers.categories.mockReset()
    repos.prayers.update.mockReset()
    repos.prayers.remove.mockReset()
    repos.prayers.categories.mockResolvedValue({ ok: true, data: ['Poranne'] })
    repos.prayers.page.mockResolvedValue({
      ok: true,
      data: {
        items: [prayer('m1', 'Ojcze nasz'), prayer('m2', 'Zdrowaś')],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
    repos.prayers.update.mockImplementation(async (id: string) => ({
      ok: true,
      data: prayer(id, 'Ojcze nasz'),
    }))
    repos.prayers.remove.mockResolvedValue({ ok: true, data: undefined })
  })

  async function selectAllPrayers() {
    const wrapper = await mountPrayers()
    await setSelectAllPrayers(wrapper, true)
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
    const wrapper = await selectAllPrayers()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(true)

    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()

    expect(repos.prayers.remove).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="bulk-delete-dialog"]')?.textContent).toContain('2')

    await bodyClick('bulk-delete-confirm')

    expect(repos.prayers.remove).toHaveBeenCalledTimes(2)
    expect(repos.prayers.remove).toHaveBeenCalledWith('m1')
    expect(repos.prayers.remove).toHaveBeenCalledWith('m2')
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(false)
  })

  it('anulowanie bulk delete nie usuwa niczego', async () => {
    const wrapper = await selectAllPrayers()

    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    await bodyClick('bulk-delete-cancel')

    expect(repos.prayers.remove).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(true)
  })

  it('bulk publish wycofuje, gdy wszystko opublikowane (pętla bez expectedUpdatedAt)', async () => {
    const wrapper = await selectAllPrayers()

    expect(wrapper.find('[data-testid="bulk-publish"]').text()).toContain('Wycofaj')
    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()

    expect(repos.prayers.update).not.toHaveBeenCalled()
    await bodyClick('bulk-publish-confirm')

    expect(repos.prayers.update).toHaveBeenCalledTimes(2)
    expect(repos.prayers.update).toHaveBeenCalledWith('m1', { isPublished: false })
    expect(repos.prayers.update).toHaveBeenCalledWith('m2', { isPublished: false })
    for (const call of repos.prayers.update.mock.calls) expect(call).toHaveLength(2)
  })

  it('bulk publish publikuje, gdy choć jeden szkic', async () => {
    repos.prayers.page.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...prayer('m1', 'Ojcze nasz'), isPublished: true },
          { ...prayer('m2', 'Zdrowaś'), isPublished: false },
        ],
        page: 1,
        perPage: 10,
        totalItems: 2,
        totalPages: 1,
      },
    })
    const wrapper = await selectAllPrayers()

    expect(wrapper.find('[data-testid="bulk-publish"]').text()).toContain('Opublikuj')
    await wrapper.find('[data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    await bodyClick('bulk-publish-confirm')

    expect(repos.prayers.update).toHaveBeenCalledWith('m1', { isPublished: true })
    expect(repos.prayers.update).toHaveBeenCalledWith('m2', { isPublished: true })
  })

  it('move save przenosi pętlą do wybranej pielgrzymki', async () => {
    const wrapper = await selectAllPrayers()

    await wrapper.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    wrapper.findComponent(MoveDialog).vm.$emit('save', 'p2')
    await flushPromises()

    expect(repos.prayers.update).toHaveBeenCalledTimes(2)
    expect(repos.prayers.update).toHaveBeenCalledWith('m1', { pilgrimage: 'p2' })
    expect(repos.prayers.update).toHaveBeenCalledWith('m2', { pilgrimage: 'p2' })
  })
})
