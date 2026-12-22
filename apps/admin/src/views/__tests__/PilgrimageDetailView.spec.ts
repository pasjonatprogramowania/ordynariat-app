/**
 * Szczegóły pielgrzymki: po zapisie formularza kontekst panelu musi znać nowe
 * wartości (np. flagę czatu), inaczej menu i widoki czatu zostają ze starym stanem.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import PilgrimageDetailView from '../PilgrimageDetailView.vue'

const { loadContext, getById } = vi.hoisted(() => ({
  loadContext: vi.fn().mockResolvedValue(undefined),
  getById: vi.fn(),
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    available: [],
    activeId: 'p1',
    load: loadContext,
    syncFromRoute: vi.fn(),
    select: vi.fn(),
  }),
}))

vi.mock('@/stores/adminSession', () => ({
  adminRepos: {
    pilgrimages: { getById, archive: vi.fn(), remove: vi.fn() },
  },
}))

vi.mock('@/composables/useRefreshOnResume', () => ({ useRefreshOnResume: vi.fn() }))

const pilgrimage = {
  id: 'p1',
  name: 'Pielgrzymka A',
  slug: 'pielgrzymka-a',
  edition: 2026,
  startDate: '2026-08-01',
  endDate: '2026-08-15',
  status: 'published',
  enrollmentOpen: true,
  collectPesel: false,
  chatDisabled: false,
  retentionMonths: 12,
}

const mountView = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/pielgrzymki/:id', name: 'admin-pilgrimage', component: PilgrimageDetailView },
      { path: '/pielgrzymki', name: 'admin-pilgrimages', component: { template: '<div />' } },
      { path: '/uczestnicy/:id', name: 'admin-participants', component: { template: '<div />' } },
    ],
  })
  await router.push('/pielgrzymki/p1')
  await router.isReady()
  return mount(PilgrimageDetailView, {
    global: {
      plugins: [Quasar, i18n, router],
      stubs: { PilgrimageFormDialog: true },
    },
  })
}

describe('PilgrimageDetailView - zapis formularza', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getById.mockResolvedValue({ ok: true, data: pilgrimage })
  })

  it('po zapisie przeładowuje kontekst panelu bez reloadu strony', async () => {
    const wrapper = await mountView()
    await flushPromises()
    loadContext.mockClear()

    wrapper.findComponent({ name: 'PilgrimageFormDialog' }).vm.$emit('saved')
    await flushPromises()

    expect(loadContext).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
