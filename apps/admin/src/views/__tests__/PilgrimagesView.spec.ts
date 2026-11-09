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
  QTr,
  Quasar,
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import i18n from '@/i18n'
import PilgrimagesView from '../PilgrimagesView.vue'

/** QDialog teleportuje treść do body — przyciski i teksty dialogów przez body. */
const bodyBtn = (testid: string): HTMLElement => {
  const el = document.body.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`brak [data-testid="${testid}"]`)
  return el as HTMLElement
}

const setBodyInput = (testid: string, value: string): void => {
  // Quasar kładzie fallthrough attrs wprost na natywnym input QInput.
  const host = document.body.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement | null
  if (!host) throw new Error(`brak input [data-testid="${testid}"]`)
  const input = host.tagName === 'INPUT' ? host : host.querySelector('input')
  if (!input) throw new Error(`brak input [data-testid="${testid}"]`)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const liveWrappers: { unmount: () => void }[] = []

afterEach(() => {
  while (liveWrappers.length) liveWrappers.pop()?.unmount()
  document.body.innerHTML = ''
})

const { repos, contextState, gridState } = vi.hoisted(() => ({
  repos: { pilgrimages: { archive: vi.fn(), remove: vi.fn() } },
  contextState: {
    available: [
      { id: 'p1', name: 'Pielgrzymka A', slug: 'a', status: 'draft' },
      { id: 'p2', name: 'Pielgrzymka B', slug: 'b', status: 'published' },
    ],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    loading: false,
    error: '',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
    select: vi.fn(),
  },
  gridState: { value: false },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ isSuperadmin: true, canEdit: true, isStaff: true }),
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: ref(10),
    rowsPerPageOptions: [10, 25, 50],
    isGrid: computed(() => gridState.value),
  }),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

async function mountPilgrimages() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/pielgrzymki', name: 'admin-pilgrimages', component: PilgrimagesView }],
  })
  await router.push('/pielgrzymki')
  await router.isReady()
  const wrapper = mount(PilgrimagesView, {
    attachTo: document.body,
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
        QTr,
      },
      stubs: { PilgrimageFormDialog: true },
    },
  })
  await flushPromises()
  liveWrappers.push(wrapper)
  return wrapper
}

function resetMocks() {
  gridState.value = false
  repos.pilgrimages.archive.mockReset()
  repos.pilgrimages.remove.mockReset()
  repos.pilgrimages.archive.mockResolvedValue({ ok: true })
  repos.pilgrimages.remove.mockResolvedValue({ ok: true })
  contextState.load.mockClear()
  contextState.load.mockResolvedValue(undefined)
  vi.mocked(Notify.create).mockClear()
}

describe('PilgrimagesView - multi-select jak w Uczestnikach', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetMocks()
  })

  function tableOf(wrapper: Awaited<ReturnType<typeof mountPilgrimages>>) {
    return wrapper.findComponent(QTable)
  }

  it('tabela ma selection multiple z v-model:selected', async () => {
    const wrapper = await mountPilgrimages()
    const table = tableOf(wrapper)
    expect(table.exists()).toBe(true)
    expect(table.props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze', async () => {
    gridState.value = true
    const wrapper = await mountPilgrimages()
    const selectAll = wrapper.findComponent('[data-testid="admin-pilgrimages-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain(i18n.global.t('common.selectAll'))
    await selectAll.findComponent(QCheckbox).setValue(true)
    expect(tableOf(wrapper).props('selected')).toHaveLength(2)
  })

  it('przeładowanie po archiwizacji czyści zaznaczenie', async () => {
    const wrapper = await mountPilgrimages()
    tableOf(wrapper).vm.$emit('update:selected', [contextState.available[0]])
    await flushPromises()
    expect(tableOf(wrapper).props('selected')).toHaveLength(1)

    await wrapper.find('[data-testid="admin-pilgrimage-archive-p1"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-pilgrimage-archive-submit').click()
    await flushPromises()

    expect(repos.pilgrimages.archive).toHaveBeenCalledWith('p1', undefined)
    expect(tableOf(wrapper).props('selected')).toHaveLength(0)
  })

  it('desktop: akcje mają podpisy tekstowe', async () => {
    const wrapper = await mountPilgrimages()
    const tableText = wrapper.find('[data-testid="admin-pilgrimages-table"]').text()
    expect(tableText).toContain(i18n.global.t('common.open'))
    expect(tableText).toContain(i18n.global.t('common.edit'))
  })

  it('karty: checkbox 44x44 i akcje z podpisami pod treścią', async () => {
    gridState.value = true
    const wrapper = await mountPilgrimages()
    const card = wrapper.find('[data-testid="admin-pilgrimage-row-p1"]')
    expect(card.exists()).toBe(true)
    const selectBox = card.find('[data-testid="admin-pilgrimage-row-p1-select"]')
    expect(selectBox.exists()).toBe(true)
    const style = selectBox.attributes('style') ?? ''
    expect(style).toMatch(/44px/)
    expect(card.text()).toContain(i18n.global.t('common.edit'))
  })

  it('negatywny: błędna nazwa w potwierdzeniu blokuje twarde usunięcie', async () => {
    const wrapper = await mountPilgrimages()
    await wrapper.find('[data-testid="admin-pilgrimage-delete-p1"]').trigger('click')
    await flushPromises()
    setBodyInput('admin-pilgrimage-delete-confirm', 'Zła nazwa')
    await flushPromises()
    expect(bodyBtn('admin-pilgrimage-delete-submit').getAttribute('disabled')).not.toBeNull()
    expect(repos.pilgrimages.remove).not.toHaveBeenCalled()
  })
})

describe('PilgrimagesView - zbiorcze usuwanie (BulkActionsBar, tylko delete)', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await mountPilgrimages()
    wrapper.findComponent(QTable).vm.$emit('update:selected', [...contextState.available])
    await flushPromises()
    const table = wrapper.find('[data-testid="admin-pilgrimages-table"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const scope = wrapper.find('[data-testid="admin-pilgrimages-bulk"]')
    expect(scope.exists()).toBe(true)
    expect(scope.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(scope.find('[data-testid="bulk-bar"]').exists()).toBe(true)
    wrapper.unmount()
  })
  beforeEach(() => {
    setActivePinia(createPinia())
    resetMocks()
  })

  it('bar pokazuje liczbę i usuwa po dialogu z liczbą', async () => {
    const wrapper = await mountPilgrimages()
    wrapper.findComponent(QTable).vm.$emit('update:selected', [...contextState.available])
    await flushPromises()

    const scope = wrapper.find('[data-testid="admin-pilgrimages-bulk"]')
    expect(scope.find('[data-testid="bulk-bar"]').exists()).toBe(true)
    expect(scope.text()).toContain('2')
    // Brak sensownego celu przenosin ani flagi publikacji: tylko delete.
    expect(scope.find('[data-testid="bulk-assign"]').exists()).toBe(false)
    expect(scope.find('[data-testid="bulk-publish"]').exists()).toBe(false)

    await scope.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    const dialogText = document.body.querySelector(
      '[data-testid="admin-pilgrimages-bulk-delete"]',
    )?.textContent
    expect(dialogText).toContain('2')

    bodyBtn('admin-pilgrimages-bulk-delete-confirm').click()
    await flushPromises()

    expect(repos.pilgrimages.remove).toHaveBeenCalledTimes(2)
    expect(repos.pilgrimages.remove).toHaveBeenCalledWith('p1')
    expect(repos.pilgrimages.remove).toHaveBeenCalledWith('p2')
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('negatywny: błąd częściowy zgłasza Notify i czyści zaznaczenie', async () => {
    const wrapper = await mountPilgrimages()
    wrapper.findComponent(QTable).vm.$emit('update:selected', [contextState.available[0]])
    await flushPromises()
    repos.pilgrimages.remove.mockResolvedValueOnce({
      ok: false,
      error: { message: 'Bum' },
    })

    await wrapper.find('[data-testid="admin-pilgrimages-bulk"] [data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-pilgrimages-bulk-delete-confirm').click()
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })
})

describe('PilgrimagesView - przycisk tworzenia w dolnym pasku', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetMocks()
  })

  it('przycisk Nowa pielgrzymka jest w dolnym pasku utd-admin-bar', async () => {
    const wrapper = await mountPilgrimages()
    const bar = wrapper.find('.utd-admin-bar')
    expect(bar.exists()).toBe(true)
    const create = bar.find('[data-testid="admin-pilgrimage-create"]')
    expect(create.exists()).toBe(true)
    await create.trigger('click')
    await flushPromises()
    const form = wrapper.findComponent({ name: 'PilgrimageFormDialog' })
    expect(form.exists()).toBe(true)
    expect(form.props('modelValue')).toBe(true)
    wrapper.unmount()
  })

  it('brak duplikatu przycisku tworzenia poza dolnym paskiem', async () => {
    const wrapper = await mountPilgrimages()
    const creates = wrapper.findAll('[data-testid="admin-pilgrimage-create"]')
    expect(creates).toHaveLength(1)
    expect(creates[0]?.element.closest('.utd-admin-bar')).not.toBeNull()
    wrapper.unmount()
  })
})
