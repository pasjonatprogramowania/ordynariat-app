import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminContextStore } from '@/stores/adminContext'
import ContextBar from '../ContextBar.vue'
import PilgrimagePickerDialog from '../PilgrimagePickerDialog.vue'

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  return { ...actual, clearCache: vi.fn() }
})

const pilgrimage = (id: string, name: string) => ({
  id,
  slug: id,
  name,
  edition: 1,
  startDate: '2026-07-01',
  endDate: '2026-07-10',
  status: 'published' as const,
  enrollmentOpen: false,
  collectPesel: false,
  chatDisabled: false,
  retentionMonths: 12,
})

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/pielgrzymki/:id/uczestnicy',
        name: 'admin-participants',
        component: { template: '<div />' },
        meta: { contextFromParams: true },
      },
      { path: '/piesni', name: 'admin-songs', component: { template: '<div />' } },
    ],
  })

describe('ContextBar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('zmiana kontekstu na trasie z :id przenosi adres na pielgrzymkę B', async () => {
    const router = makeRouter()
    await router.push('/pielgrzymki/A/uczestnicy')
    await router.isReady()
    const context = useAdminContextStore()
    context.available = [pilgrimage('A', 'Pielgrzymka A'), pilgrimage('B', 'Pielgrzymka B')]

    const wrapper = mount(ContextBar, {
      global: { plugins: [Quasar, i18n, router] },
    })
    wrapper.findComponent(PilgrimagePickerDialog).vm.$emit('select', 'B')
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(router.currentRoute.value.params.id).toBe('B')
    expect(context.activeId).toBe('B')
  })

  it('na trasie bez :id zmienia kontekst bez zmiany adresu', async () => {
    const router = makeRouter()
    await router.push('/piesni')
    await router.isReady()
    const context = useAdminContextStore()
    context.available = [pilgrimage('A', 'Pielgrzymka A'), pilgrimage('B', 'Pielgrzymka B')]

    const wrapper = mount(ContextBar, {
      global: { plugins: [Quasar, i18n, router] },
    })
    wrapper.findComponent(PilgrimagePickerDialog).vm.$emit('select', 'B')
    await wrapper.vm.$nextTick()

    expect(router.currentRoute.value.path).toBe('/piesni')
    expect(context.activeId).toBe('B')
  })
})
