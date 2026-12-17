// Panel nagrań organizatora (ADR-0069): kategorie, status konwersji, ponawianie, kolejność, zaznaczanie.
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QInput,
  QTable,
  QTd,
  QTr,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import RecordingsView from '../RecordingsView.vue'

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const { sessionState, contextState, viewModeState, repos } = vi.hoisted(() => ({
  sessionState: { repos: null as unknown, canEdit: true, isStaff: true, isSuperadmin: true },
  viewModeState: { isPreview: false },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    recordings: {
      listCategories: vi.fn(),
      listRecordings: vi.fn(),
      createCategory: vi.fn(),
      updateCategory: vi.fn(),
      removeCategory: vi.fn(),
      createRecording: vi.fn(),
      updateRecording: vi.fn(),
      removeRecording: vi.fn(),
      retry: vi.fn(),
      uploadSource: vi.fn(),
      audioUrl: vi.fn(),
    },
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

vi.mock('@/stores/viewMode', () => ({
  useAdminViewModeStore: () => viewModeState,
}))

const category = (id: string, name: string, sortOrder: number) => ({
  id,
  pilgrimage: 'p1',
  name,
  sortOrder,
  updatedAt: '2026-12-01T00:00:00Z',
})

const recording = (id: string, title: string, status: string, sortOrder: number, error = '') => ({
  id,
  category: 'c1',
  title,
  status,
  sortOrder,
  error,
  updatedAt: '2026-12-01T00:00:00Z',
})

const ok = <T>(data: T) => ({ ok: true as const, data })

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/nagrania', name: 'admin-recordings', component: RecordingsView }],
  })
  await router.push('/nagrania')
  await router.isReady()
  const wrapper = mount(RecordingsView, {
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
        QInput,
        QTable,
        QTd,
        QTr,
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  sessionState.canEdit = true
  sessionState.isSuperadmin = true
  viewModeState.isPreview = false
  repos.recordings.listCategories.mockResolvedValue(
    ok([category('c1', 'Droga Krzyżowa', 0), category('c2', 'Miasto', 1)]),
  )
  repos.recordings.listRecordings.mockImplementation(async (categoryId: string) =>
    categoryId === 'c1'
      ? ok([
          recording('n1', 'Stacja I', 'ready', 0),
          recording('n2', 'Stacja II', 'failed', 1, 'brak strumienia audio'),
          recording('n3', 'Stacja III', 'pending', 2),
        ])
      : ok([]),
  )
  repos.recordings.retry.mockResolvedValue(ok(recording('n2', 'Stacja II', 'pending', 1)))
  repos.recordings.updateCategory.mockResolvedValue(ok(category('c1', 'Droga Krzyżowa', 0)))
  repos.recordings.updateRecording.mockResolvedValue(ok(recording('n1', 'Stacja I', 'ready', 0)))
  repos.recordings.createCategory.mockResolvedValue(ok(category('c3', 'Nowa', 2)))
  repos.recordings.removeRecording.mockResolvedValue(ok(undefined))
})

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('RecordingsView (panel organizatora)', () => {
  it('wczytuje kategorie i nagrania aktywnej pielgrzymki, świeże dane', async () => {
    const wrapper = await mountView()

    expect(repos.recordings.listCategories).toHaveBeenCalledWith('p1', { fresh: true })
    expect(repos.recordings.listRecordings).toHaveBeenCalledWith('c1', { fresh: true })
    expect(wrapper.find('[data-testid="admin-recording-row-n1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-recording-row-n2"]').exists()).toBe(true)
  })

  it('ponawia konwersję nagrania z błędem, a nagranie gotowe nie ma tego przycisku', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="admin-recording-retry-n2"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-recording-retry-n1"]').exists()).toBe(false)

    await wrapper.find('[data-testid="admin-recording-retry-n2"]').trigger('click')
    await flushPromises()

    expect(repos.recordings.retry).toHaveBeenCalledWith('n2')
  })

  it('tworzy kategorię przypisaną do aktywnej pielgrzymki', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="admin-recording-category-add"]').trigger('click')
    await flushPromises()
    // QInput przekazuje data-testid na natywny <input>.
    const input = document.body.querySelector<HTMLInputElement>(
      '[data-testid="admin-recording-category-name"]',
    )
    if (!input) throw new Error('brak pola nazwy kategorii')
    input.value = 'Nowa'
    input.dispatchEvent(new Event('input'))
    document.body.querySelector<HTMLButtonElement>('[data-testid="admin-recording-category-save"]')?.click()
    await flushPromises()

    expect(repos.recordings.createCategory).toHaveBeenCalledWith({ name: 'Nowa', pilgrimage: 'p1' })
  })

  it('kategorii z nagraniami nie da się usunąć (przycisk zablokowany)', async () => {
    const wrapper = await mountView()

    const button = wrapper.find('[data-testid="admin-recording-category-delete-c1"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(repos.recordings.removeCategory).not.toHaveBeenCalled()
  })

  it('przesunięcie nagrania w górę zamienia kolejność dwóch sąsiadów', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="admin-recording-move-up-n2"]').trigger('click')
    await flushPromises()

    expect(repos.recordings.updateRecording).toHaveBeenCalledWith(
      'n2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    expect(repos.recordings.updateRecording).toHaveBeenCalledWith(
      'n1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
  })

  it('zaznaczone nagrania usuwa po potwierdzeniu, każde osobno', async () => {
    const wrapper = await mountView()
    const table = wrapper.findComponent(QTable)

    table.vm.$emit('update:selected', [
      { id: 'n1', title: 'Stacja I' },
      { id: 'n2', title: 'Stacja II' },
    ])
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    document.body.querySelector<HTMLButtonElement>('[data-testid="admin-recordings-bulk-confirm"]')?.click()
    await flushPromises()

    expect(repos.recordings.removeRecording).toHaveBeenCalledTimes(2)
    expect(repos.recordings.removeRecording).toHaveBeenCalledWith('n1')
    expect(repos.recordings.removeRecording).toHaveBeenCalledWith('n2')
  })

  it('edytuje tytuł i opis nagrania', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="admin-recording-edit-n1"]').trigger('click')
    await flushPromises()
    const title = document.body.querySelector<HTMLInputElement>('[data-testid="admin-recording-edit-title"]')
    if (!title) throw new Error('brak pola tytułu')
    title.value = 'Stacja I nowa'
    title.dispatchEvent(new Event('input'))
    document.body.querySelector<HTMLButtonElement>('[data-testid="admin-recording-edit-save"]')?.click()
    await flushPromises()

    expect(repos.recordings.updateRecording).toHaveBeenCalledWith(
      'n1',
      {
        title: 'Stacja I nowa',
        description: '',
      },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
  })

  it('kategorię wspólną zwykły admin widzi tylko do odczytu', async () => {
    sessionState.isSuperadmin = false
    repos.recordings.listCategories.mockResolvedValue(ok([{ id: 'c0', name: 'Wspólne', sortOrder: 0 }]))
    repos.recordings.listRecordings.mockResolvedValue(ok([recording('n0', 'Wspólne', 'ready', 0)]))

    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="admin-recording-category-edit-c0"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-recording-category-delete-c0"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-recordings-file"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-recordings-shared-hint"]').exists()).toBe(true)
  })

  it('gdy coś czeka w kolejce, lista odświeża się co 5 s', async () => {
    vi.useFakeTimers()
    await mountView()
    const before = repos.recordings.listRecordings.mock.calls.length

    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()

    expect(repos.recordings.listRecordings.mock.calls.length).toBeGreaterThan(before)
  })

  it('podgląd pielgrzyma ukrywa akcje zapisu', async () => {
    viewModeState.isPreview = true

    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="admin-recording-category-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-recordings-upload"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-recording-edit-n1"]').exists()).toBe(false)
  })

  it('przycisk zmiany kolejności nagrań ma kompaktowy padding na mobile', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="admin-recordings-reorder-open"]').classes()).toContain(
      'recordings-reorder-button',
    )
  })

  it('przesunięcie kategorii przez ReorderList zapisuje spójne sortOrder', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="admin-recording-category-reorder-up-c2"]').trigger('click')
    await flushPromises()

    expect(repos.recordings.updateCategory).toHaveBeenCalledWith(
      'c2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    expect(repos.recordings.updateCategory).toHaveBeenCalledWith(
      'c1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    wrapper.unmount()
  })
})
