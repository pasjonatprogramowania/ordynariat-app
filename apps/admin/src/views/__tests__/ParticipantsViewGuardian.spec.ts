/**
 * ParticipantsView dla opiekuna (ADR-0042): read-only (brak przycisków
 * zapisu), odczyt listy działa, zapytanie filtrowane do własnej grupy.
 */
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
  QOptionGroup,
  QSelect,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import ParticipantsView from '../ParticipantsView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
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
  useAdminSessionStore: () => ({
    canEdit: false,
    isStaff: true,
    user: { id: 'u-op', email: 'opiekun@example.com', role: 'opiekun', guardianGroup: 'g1' },
  }),
  adminRepos: repos,
}))
vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))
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

const participant = (id: string, group: string | null) => ({
  id,
  pilgrimage: 'p1',
  firstName: 'Anna',
  lastName: `Osoba ${id}`,
  status: 'confirmed',
  group,
  phone: '+48 000 000 000',
  email: `${id}@example.com`,
  createdAt: '2024-01-01T00:00:00Z',
})

async function mountAsGuardian() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/pielgrzymki/:id/uczestnicy', name: 'admin-participants', component: ParticipantsView },
      { path: '/uczestnicy/:id', name: 'admin-participant', component: { template: '<div />' } },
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
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('ParticipantsView - opiekun read-only (ADR-0042)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.participants.listPage.mockReset()
    repos.groups.list.mockReset()
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [participant('s1', 'g1')], totalItems: 1, page: 1 },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
  })

  it('odczyt działa: wiersze własnej grupy są na liście', async () => {
    const wrapper = await mountAsGuardian()
    const rows = wrapper.findComponent(QTable).props('rows') as unknown[]
    expect(rows).toHaveLength(1)
    wrapper.unmount()
  })

  it('zapytanie zawiera filtr własnej grupy', async () => {
    const wrapper = await mountAsGuardian()
    expect(repos.participants.listPage).toHaveBeenCalled()
    const last = repos.participants.listPage.mock.calls.at(-1) as [string, { filter?: string }]
    expect(last[0]).toBe('p1')
    expect(last[1].filter ?? '').toContain('group = "g1"')
    wrapper.unmount()
  })

  it('brak przycisków zapisu: dodaj, import, edytuj, usuń, bulk', async () => {
    const wrapper = await mountAsGuardian()
    expect(wrapper.find('[data-testid="admin-participants-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-participants-import-open"]').exists()).toBe(false)
    expect(wrapper.findComponent(BulkActionsBar).exists()).toBe(false)
    const tableButtons = wrapper.findComponent(QTable).findAllComponents(QBtn)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-pencil')).toHaveLength(0)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-delete')).toHaveLength(0)
    wrapper.unmount()
  })

  it('negatywny: przycisk Usuń nie istnieje nigdzie w widoku', async () => {
    const wrapper = await mountAsGuardian()
    const deleteButtons = wrapper
      .findAllComponents(QBtn)
      .filter((b) => b.props('icon') === 'mdi-delete' || b.props('color') === 'negative')
    expect(deleteButtons).toHaveLength(0)
    wrapper.unmount()
  })

  it('grupa opiekuna spoza tej pielgrzymki: select nie pokazuje surowego id', async () => {
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    const wrapper = await mountAsGuardian()
    const selects = wrapper.findAllComponents(QSelect)
    expect(selects.some((s) => s.props('modelValue') === 'g1')).toBe(false)
    wrapper.unmount()
  })

  it('detal uczestnika (Otwórz) zostaje dostępny', async () => {
    const wrapper = await mountAsGuardian()
    const tableButtons = wrapper.findComponent(QTable).findAllComponents(QBtn)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-eye').length).toBeGreaterThan(0)
    wrapper.unmount()
  })
})
