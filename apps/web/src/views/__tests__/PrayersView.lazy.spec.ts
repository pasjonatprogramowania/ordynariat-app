import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QChip,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QSelect,
  QSpinnerDots,
  Quasar,
} from 'quasar'
import { createPinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paginated, Prayer, Result } from '@ordynariat/shared'
import i18n from '@/i18n'
import PrayersView from '../PrayersView.vue'

const { repos } = vi.hoisted(() => ({
  repos: {
    songs: { page: vi.fn(), categories: vi.fn() },
    prayers: { page: vi.fn(), categories: vi.fn() },
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => repos }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []
  static autoFire = true

  readonly elements = new Set<Element>()

  private readonly callback: IntersectionObserverCallback

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    MockIntersectionObserver.instances.push(this)
  }

  observe(target: Element): void {
    this.elements.add(target)
    if (MockIntersectionObserver.autoFire) this.trigger(target)
  }

  unobserve(target: Element): void {
    this.elements.delete(target)
  }

  disconnect(): void {
    this.elements.clear()
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  trigger(target: Element, isIntersecting = true): void {
    const entry = { target, isIntersecting } as IntersectionObserverEntry
    this.callback([entry], this as unknown as IntersectionObserver)
  }
}

const originalIntersectionObserver = globalThis.IntersectionObserver
const wrappers: VueWrapper[] = []

const prayers: Prayer[] = [
  {
    id: 'prayer-1',
    pilgrimage: 'pil-1',
    slug: 'msza',
    title: 'Msza święta',
    category: 'Msza',
    subtitle: 'Podtytuł pierwszy',
    body: 'Treść modlitwy mszalnej',
    isPublished: true,
  },
  {
    id: 'prayer-2',
    pilgrimage: 'pil-1',
    slug: 'rozaniec',
    title: 'Różaniec',
    category: 'Maryjne',
    subtitle: 'Podtytuł drugi',
    body: 'Zdrowaś Maryjo',
    isPublished: true,
  },
]

const page = (items: Prayer[], pageNumber: number, totalPages: number): Result<Paginated<Prayer>> => ({
  ok: true,
  data: { items, page: pageNumber, perPage: 30, totalItems: totalPages * 50, totalPages },
})

const resetSpy = vi.fn()
const InfiniteScrollStub = defineComponent({
  name: 'QInfiniteScroll',
  props: { disable: { type: Boolean, default: false } },
  emits: ['load'],
  setup(_props, { slots, expose }) {
    expose({ reset: resetSpy })
    return () => h('div', { 'data-testid': 'infinite-scroll' }, [slots.default?.()])
  },
})

async function mountPrayers(): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/modlitwy', name: 'modlitwy', component: { template: '<div />' } },
      { path: '/modlitwy/:slug', name: 'modlitwa', component: { template: '<div />' } },
    ],
  })
  await router.push('/modlitwy')
  await router.isReady()

  const wrapper = mount(PrayersView, {
    global: {
      plugins: [Quasar, i18n, router, createPinia()],
      components: {
        QBanner,
        QBtn,
        QChip,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QSelect,
        QSpinnerDots,
      },
      stubs: { QInfiniteScroll: InfiniteScrollStub },
    },
  })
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
  MockIntersectionObserver.autoFire = true
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
  resetSpy.mockClear()
  repos.prayers.page.mockReset()
  repos.prayers.page.mockResolvedValue(page(prayers, 1, 1))
  repos.prayers.categories.mockReset()
  repos.prayers.categories.mockResolvedValue({ ok: true, data: ['Maryjne', 'Msza'] })
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  if (originalIntersectionObserver === undefined) {
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')
  } else {
    globalThis.IntersectionObserver = originalIntersectionObserver
  }
})

describe('PrayersView', () => {
  it('wczytuje pierwszą stronę modlitw, a nie całą bazę', async () => {
    const wrapper = await mountPrayers()
    await flushPromises()

    expect(repos.prayers.page).toHaveBeenCalledWith('pil-1', { page: 1, perPage: 30 })
    expect(wrapper.findAllComponents(QItem)).toHaveLength(2)
    expect(wrapper.text()).toContain('Msza święta')
  })

  it('renderuje metadane wiersza dopiero po przecięciu i nie pobiera przy tym danych', async () => {
    MockIntersectionObserver.autoFire = false
    const wrapper = await mountPrayers()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="prayers-row-placeholder"]')).toHaveLength(2)
    const calls = repos.prayers.page.mock.calls.length

    const observer = currentObserver()
    const [first, second] = [...observer.elements]
    observer.trigger(first!)
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('[data-testid="prayers-row-placeholder"]')).toHaveLength(1)
    expect(repos.prayers.page).toHaveBeenCalledTimes(calls)

    observer.trigger(second!)
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('[data-testid="prayers-row-placeholder"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('Maryjne')
  })

  it('zmiana frazy resetuje listę, a nowe wiersze znów czekają na przecięcie', async () => {
    MockIntersectionObserver.autoFire = false
    const wrapper = await mountPrayers()
    await flushPromises()
    resetSpy.mockClear()

    repos.prayers.page.mockResolvedValueOnce(page([prayers[1]!], 1, 1))
    await wrapper.get('input').setValue('różaniec')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await flushPromises()

    expect(repos.prayers.page).toHaveBeenLastCalledWith('pil-1', {
      page: 1,
      perPage: 30,
      search: 'różaniec',
    })
    expect(resetSpy).toHaveBeenCalled()
    expect(wrapper.text()).toContain('Różaniec')
    expect(wrapper.text()).not.toContain('Maryjne')

    const observer = currentObserver()
    const latest = [...observer.elements].at(-1)
    observer.trigger(latest!)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('Maryjne')
  })
})
