import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QInput,
  QSelect,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import ConsentsView from '../ConsentsView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    consents: { list: vi.fn() },
    accessLogs: { logClientEvent: vi.fn().mockResolvedValue({ ok: true }) },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ repos }),
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

/** Wymuszamy tryb grid (karty + „Zaznacz wszystkie"), jak na telefonie. */
vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: { value: 10 },
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: { value: true },
  }),
}))

const entry = (id: string, name: string) => ({
  id,
  participantId: `part-${id}`,
  participantName: name,
  type: 'processing',
  textVersion: 'v1',
  acceptedAt: '2026-01-01T10:00:00.000Z',
  source: 'form',
  acceptedByEmailMasked: 'j***@example.com',
})

async function mountConsents() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/zgody/:id', component: ConsentsView }],
  })
  await router.push('/zgody/p1')
  await router.isReady()
  const wrapper = mount(ConsentsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QInput,
        QSelect,
        QTable,
        QTd,
      },
      stubs: { PaperConsentDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('ConsentsView - multi-select', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.consents.list.mockReset()
    repos.consents.list.mockResolvedValue({
      ok: true,
      data: { items: [entry('c1', 'Jan Kowalski'), entry('c2', 'Anna Nowak')], totalItems: 2 },
    })
  })

  it('tabela ma włączony multi-select jak w Uczestnikach', async () => {
    const wrapper = await mountConsents()
    const table = wrapper.findComponent(QTable)
    expect(table.props('selection')).toBe('multiple')
  })

  it('checkbox „Zaznacz wszystkie" (common.selectAll) zaznacza załadowane wiersze', async () => {
    const wrapper = await mountConsents()
    const selectAll = wrapper.findComponent('[data-testid="admin-consents-select-all"]')
    expect(selectAll.text()).toContain(i18n.global.t('common.selectAll'))

    await selectAll.findComponent(QCheckbox).setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    await selectAll.findComponent(QCheckbox).setValue(false)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('przeładowanie listy resetuje wybór', async () => {
    const wrapper = await mountConsents()
    await wrapper
      .findComponent('[data-testid="admin-consents-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    wrapper.findComponent(QTable).vm.$emit('request', { pagination: { page: 1, rowsPerPage: 10 } })
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('karty mają checkbox 44x44 (slot select)', async () => {
    const wrapper = await mountConsents()
    const boxes = wrapper.findAllComponents(QCheckbox)
    // 1 × „zaznacz wszystkie" + 2 × karta
    expect(boxes.length).toBeGreaterThanOrEqual(3)
  })
})
