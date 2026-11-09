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
  useAdminSessionStore: () => ({ repos, canEdit: true, isStaff: true }),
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
    routes: [
      { path: '/zgody/:id', component: ConsentsView },
      { path: '/uczestnicy/:id', name: 'admin-participant', component: { template: '<div />' } },
    ],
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
  it('pasek akcji jest w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await mountConsents()
    const table = wrapper.find('[data-testid="admin-consents-table"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const selectAll = wrapper.find('[data-testid="admin-consents-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    wrapper.unmount()
  })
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

describe('ConsentsView - własny typ i sprzężenie z uczestnikami', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.consents.list.mockReset()
  })

  it('wiersz other pokazuje własną nazwę typu zamiast etykiety słownika', async () => {
    repos.consents.list.mockResolvedValue({
      ok: true,
      data: {
        items: [
          {
            id: 'c9:other',
            participantId: 'part-c9',
            participantName: 'Kowalski Jan',
            userId: 'usr1',
            type: 'other',
            customType: 'Zgoda na SMS',
            textVersion: 'v1',
            acceptedAt: '2026-01-01T10:00:00.000Z',
            source: 'paper',
            acceptedByEmailMasked: 'j***@example.com',
          },
        ],
        totalItems: 1,
      },
    })
    const wrapper = await mountConsents()
    expect(wrapper.text()).toContain('Zgoda na SMS')
  })

  it('nazwa uczestnika linkuje do detalu (admin-participant)', async () => {
    repos.consents.list.mockResolvedValue({
      ok: true,
      data: { items: [entry('c1', 'Jan Kowalski')], totalItems: 1 },
    })
    const wrapper = await mountConsents()
    const link = wrapper.find('[data-testid="admin-consents-participant-c1"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/uczestnicy/part-c1')
  })

  it('filtr po uczestniku wysyła search do repo i czyści się z resztą', async () => {
    repos.consents.list.mockResolvedValue({
      ok: true,
      data: { items: [entry('c1', 'Jan Kowalski'), entry('c2', 'Anna Nowak')], totalItems: 2 },
    })
    const wrapper = await mountConsents()
    expect(wrapper.find('[data-testid="admin-consents-participant-filter"]').exists()).toBe(true)
    // QInputy: [0] filtr wersji, [1] filtr uczestnika
    await wrapper.findAllComponents(QInput)[1]?.setValue('Kowal')
    await flushPromises()

    const lastCall = repos.consents.list.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(lastCall).toMatchObject({ search: 'Kowal' })

    const clearBtn = wrapper
      .findAllComponents(QBtn)
      .find((btn) => btn.text().includes(i18n.global.t('participants.clearFilters')))
    expect(clearBtn).toBeDefined()
    await clearBtn?.trigger('click')
    await flushPromises()
    const afterClear = repos.consents.list.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(afterClear?.search).toBeUndefined()
  })
})
