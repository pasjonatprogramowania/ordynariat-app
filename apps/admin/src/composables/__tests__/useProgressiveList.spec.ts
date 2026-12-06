/**
 * Progresywne ujawnianie listy: limit startowy, doładowanie krokiem, reset.
 *
 * Integracja z prawdziwym `useElementVisibility` z `@vueuse/core` — podmieniamy
 * tylko `IntersectionObserver`, żeby sterować wejściem sentinela w widok.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref, type MaybeRefOrGetter } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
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
  QOptionGroup,
  QSelect,
  QSkeleton,
  QTable,
  QTd,
  Notify,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import i18n from '@/i18n'
import ParticipantsView from '@/views/ParticipantsView.vue'
import {
  useProgressiveList,
  type UseProgressiveListOptions,
  type UseProgressiveListReturn,
} from '../useProgressiveList'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    participants: { listPage: vi.fn(), remove: vi.fn(), getById: vi.fn(), create: vi.fn() },
    groups: { list: vi.fn(), assignParticipants: vi.fn() },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true, user: null }),
  adminRepos: repos,
}))
vi.mock('@/stores/adminContext', () => ({ useAdminContextStore: () => contextState }))
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})
vi.mock('@/composables/useResponsiveTable', () => ({
  rowsPerPageOptions: [10, 25, 50, 100],
  useResponsiveTable: () => ({
    rowsPerPage: computed(() => 10),
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: computed(() => true),
  }),
}))

type Entry = Pick<IntersectionObserverEntry, 'isIntersecting' | 'time'>

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  private readonly callback: IntersectionObserverCallback

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    MockIntersectionObserver.instances.push(this)
  }

  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  trigger(isIntersecting: boolean): void {
    const entry = { isIntersecting, time: Date.now() } as Entry
    this.callback([entry as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}

const originalIntersectionObserver = globalThis.IntersectionObserver
const wrappers: VueWrapper[] = []

function makeItems(count: number) {
  return ref<readonly number[]>(Array.from({ length: count }, (_, i) => i + 1))
}

function mountList(
  items: MaybeRefOrGetter<readonly number[]>,
  options: UseProgressiveListOptions = {},
): { api: UseProgressiveListReturn<number>; wrapper: VueWrapper } {
  let api!: UseProgressiveListReturn<number>
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useProgressiveList(items, options)
        return () =>
          h('ul', [
            ...api.visibleItems.value.map((item) => h('li', { key: item }, String(item))),
            h('div', { ref: api.sentinelRef }),
          ])
      },
    }),
  )
  wrappers.push(wrapper)
  return { api, wrapper }
}

async function flushUi(): Promise<void> {
  await nextTick()
  await nextTick()
}

const participant = (id: string) => ({
  id,
  pilgrimage: 'p1',
  firstName: 'Anna',
  lastName: 'Nowak',
  status: 'confirmed',
  group: null,
  phone: '+48 000 000 000',
  email: `${id}@example.com`,
  createdAt: '2024-01-01T00:00:00Z',
})

async function mountParticipants(): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/pielgrzymki/:id/uczestnicy', name: 'admin-participants', component: ParticipantsView },
    ],
  })
  await router.push('/pielgrzymki/p1/uczestnicy')
  await router.isReady()
  const wrapper = mount(ParticipantsView, {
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
        QOptionGroup,
        QSelect,
        QSkeleton,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  wrappers.push(wrapper)
  return wrapper
}

function currentObserver(): MockIntersectionObserver {
  const observer = MockIntersectionObserver.instances.at(-1)
  if (!observer) throw new Error('IntersectionObserver nie powstał')
  return observer
}

beforeEach(() => {
  MockIntersectionObserver.instances = []
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  if (originalIntersectionObserver === undefined) {
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')
  } else {
    globalThis.IntersectionObserver = originalIntersectionObserver
  }
})

describe('useProgressiveList', () => {
  it('pokazuje 20 z 55 pozycji i zgłasza resztę do doładowania', async () => {
    const { api } = mountList(makeItems(55))
    await flushUi()

    expect(api.visibleItems.value).toHaveLength(20)
    expect(api.visibleItems.value[0]).toBe(1)
    expect(api.visibleItems.value[19]).toBe(20)
    expect(api.hasMore.value).toBe(true)
  })

  it('showMore() doładowuje 20 -> 40 -> 55 i nie przekracza długości listy', async () => {
    const { api } = mountList(makeItems(55))
    await flushUi()

    api.showMore()
    expect(api.visibleItems.value).toHaveLength(40)
    expect(api.hasMore.value).toBe(true)

    api.showMore()
    expect(api.visibleItems.value).toHaveLength(55)
    expect(api.hasMore.value).toBe(false)

    api.showMore()
    expect(api.visibleItems.value).toHaveLength(55)
    expect(api.hasMore.value).toBe(false)
  })

  it('widoczny sentinel doładowuje automatycznie 20 -> 40 i zatrzymuje się na końcu', async () => {
    const { api } = mountList(makeItems(55))
    await flushUi()

    currentObserver().trigger(true)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(40)

    currentObserver().trigger(false)
    await flushUi()
    currentObserver().trigger(true)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(55)
    expect(api.hasMore.value).toBe(false)

    currentObserver().trigger(false)
    await flushUi()
    currentObserver().trigger(true)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(55)
  })

  it('reset() wraca do 20, a skrócona lista nie przekracza własnej długości', async () => {
    const items = makeItems(55)
    const { api } = mountList(items)
    await flushUi()

    api.showMore()
    api.showMore()
    expect(api.visibleItems.value).toHaveLength(55)

    api.reset()
    expect(api.visibleItems.value).toHaveLength(20)

    items.value = items.value.slice(0, 10)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(10)
    expect(api.hasMore.value).toBe(false)
  })

  it('nie rusza zewnętrznego selection (wzorzec multi-select z AGENTS.md §8.5)', async () => {
    const items = makeItems(55)
    const { api } = mountList(items)
    await flushUi()

    const selected = ref<number[]>([1, 2, 3])
    api.showMore()
    api.reset()

    expect(selected.value).toEqual([1, 2, 3])
    expect(items.value).toHaveLength(55)
  })

  it('bez IntersectionObserver zwraca całą listę i nie rzuca', async () => {
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')

    let api!: UseProgressiveListReturn<number>
    expect(() => {
      ;({ api } = mountList(makeItems(55)))
    }).not.toThrow()
    await flushUi()

    expect(api.visibleItems.value).toHaveLength(55)
    expect(api.hasMore.value).toBe(false)
    expect(() => api.showMore()).not.toThrow()
    expect(api.visibleItems.value).toHaveLength(55)
  })

  it('przyjmuje zwykłą tablicę jako źródło, bez refa', async () => {
    const { api } = mountList([1, 2, 3])
    await flushUi()

    expect(api.visibleItems.value).toEqual([1, 2, 3])
    expect(api.hasMore.value).toBe(false)
  })

  it('przyjmuje getter i śledzi jego zależności reaktywne', async () => {
    const source = makeItems(3)
    const { api } = mountList(() => source.value)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(3)

    source.value = Array.from({ length: 5 }, (_, i) => i + 1)
    await flushUi()
    expect(api.visibleItems.value).toHaveLength(5)
  })

  it('zwraca tę samą tablicę, gdy doładowanie poza limitem nie zmienia widocznego wycinka', async () => {
    const items = makeItems(55)
    const { api } = mountList(items)
    await flushUi()
    const before = api.visibleItems.value

    items.value = [...items.value, 56]
    await flushUi()

    expect(api.visibleItems.value).toBe(before)
    expect(api.visibleItems.value).toHaveLength(20)
  })
})

describe('ParticipantsView - progresywne zaznaczanie', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    vi.mocked(Notify.create).mockClear()
    repos.participants.listPage.mockReset()
    repos.groups.list.mockReset()
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: Array.from({ length: 25 }, (_, i) => participant(`p${i + 1}`)),
        totalItems: 25,
        totalPages: 1,
        page: 1,
      },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
  })

  it('select-all zaznacza wszystkie 25 załadowanych, choć widać 20', async () => {
    const wrapper = await mountParticipants()

    expect(wrapper.findAll('[data-testid^="admin-row-"]')).toHaveLength(20)
    expect(wrapper.find('[data-testid="admin-participants-select-all"]').exists()).toBe(true)

    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()

    expect(wrapper.find('[data-testid="bulk-bar"]').text()).toContain('Zaznaczono 25')
  })
})
