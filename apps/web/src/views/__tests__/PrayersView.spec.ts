import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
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
  QSpinnerDots,
  Quasar,
} from 'quasar'
import { createPinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paginated, Prayer, Result } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import i18n from '@/i18n'
import PrayersView from '../PrayersView.vue'

/** Styl globalny żyje poza projektem web - ścieżka zależy od katalogu uruchomienia. */
const surfacesCssPath = [
  resolve(process.cwd(), 'packages/ui/src/styles/quasar-surfaces.css'),
  resolve(process.cwd(), '../../packages/ui/src/styles/quasar-surfaces.css'),
].find((path) => existsSync(path))

const { repos } = vi.hoisted(() => ({
  repos: {
    prayers: { page: vi.fn(), categories: vi.fn() },
    songs: { page: vi.fn(), categories: vi.fn() },
  },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => repos }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

const prayers: Prayer[] = [
  {
    id: 'prayer-1',
    pilgrimage: 'pil-1',
    slug: 'ojcze-nasz',
    title: 'Ojcze nasz',
    category: 'Podstawowe',
    body: 'Ojcze nasz, któryś jest w niebie',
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

async function mountPrayersView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/modlitwy', name: 'modlitwy', component: { template: '<div />' } },
      { path: '/modlitwy/:slug', name: 'modlitwa', component: { template: '<div />' } },
    ],
  })
  await router.push('/modlitwy')
  await router.isReady()

  return mount(PrayersView, {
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
        QSpinnerDots,
      },
      stubs: { QInfiniteScroll: InfiniteScrollStub },
    },
  })
}

describe('PrayersView', () => {
  beforeEach(() => {
    resetSpy.mockClear()
    repos.prayers.page.mockReset()
    repos.prayers.page.mockResolvedValue(page(prayers, 1, 1))
    repos.prayers.categories.mockReset()
    repos.prayers.categories.mockResolvedValue({ ok: true, data: ['Podstawowe'] })
  })

  it('wczytuje pierwszą stronę modlitw przez paged store', async () => {
    const wrapper = await mountPrayersView()
    await flushPromises()

    expect(repos.prayers.page).toHaveBeenCalledWith('pil-1', { page: 1, perPage: 30 })
    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)
    expect(wrapper.text()).toContain('Ojcze nasz')
  })

  it('pokazuje pusty stan dopiero po zakończeniu wczytywania', async () => {
    repos.prayers.page.mockReset()
    repos.prayers.page.mockResolvedValue(page([], 1, 0))

    const wrapper = await mountPrayersView()

    expect(wrapper.findComponent(EmptyState).exists()).toBe(false)

    await flushPromises()

    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
  })

  it('X czyszczenia w wyszukiwarce jest mniejszy, a cel dotykowy zostaje 44×44 (issue #573)', async () => {
    const wrapper = await mountPrayersView()
    await flushPromises()
    await wrapper.get('input').setValue('ojcze')
    await flushPromises()

    expect(wrapper.find('.utd-search-field').exists()).toBe(true)
    expect(wrapper.find('.utd-search-field .q-field__focusable-action').exists()).toBe(true)

    const css = readFileSync(surfacesCssPath ?? '', 'utf8')
    // Ikona 16 px zamiast 24 px, ale 44×44 px obszaru dotyku zostaje (AGENTS § 14).
    expect(css).toMatch(
      /\.utd-search-field\s+\.q-field__focusable-action\s*\{[^}]*font-size:\s*var\(--fs-md\)/,
    )
    expect(css).toMatch(
      /\.q-field:not\(\.q-field--dense\)\s+\.q-field__focusable-action\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    )
  })
})
