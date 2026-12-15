/**
 * GroupsView dla opiekuna (ADR-0042): read-only (brak przycisków zapisu),
 * odczyt działa, widoczna tylko własna grupa.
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
import GroupsView from '../GroupsView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    groups: {
      list: vi.fn(),
      listPage: vi.fn(),
      remove: vi.fn(),
      assignParticipants: vi.fn(),
      create: vi.fn(),
    },
    participants: { listPage: vi.fn() },
    users: {
      listPage: vi.fn().mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } }),
    },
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

const group = (id: string, name: string) => ({
  id,
  pilgrimage: 'p1',
  name,
  leaderName: 'Jan Kowalski',
  color: '#ff0000',
})

async function mountAsGuardian() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/p/:id/grupy', name: 'admin-groups', component: GroupsView }],
  })
  await router.push('/p/p1/grupy')
  await router.isReady()
  const wrapper = mount(GroupsView, {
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
        QSelect,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('GroupsView - opiekun read-only (ADR-0042)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.groups.listPage.mockReset()
    repos.participants.listPage.mockReset()
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: { items: [group('g1', 'Grupa 1'), group('g2', 'Grupa 2')], totalItems: 2, page: 1 },
    })
    repos.participants.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0 } })
  })

  it('widoczna tylko własna grupa opiekuna', async () => {
    const wrapper = await mountAsGuardian()
    const rows = wrapper.findComponent(QTable).props('rows') as Array<{ id: string }>

    expect(rows.map((row) => row.id)).toEqual(['g1'])
    wrapper.unmount()
  })

  it('brak przycisków zapisu: nowa, edytuj, usuń, dodaj członków, import, bulk', async () => {
    const wrapper = await mountAsGuardian()
    expect(wrapper.find('[data-testid="admin-groups-import-open"]').exists()).toBe(false)
    expect(wrapper.findComponent(BulkActionsBar).exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-group-members-g1"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-group-features-g1"]').exists()).toBe(false)
    const tableButtons = wrapper.findComponent(QTable).findAllComponents(QBtn)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-pencil')).toHaveLength(0)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-delete')).toHaveLength(0)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-account-plus')).toHaveLength(0)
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

  it('odczyt członków (licznik) działa', async () => {
    const wrapper = await mountAsGuardian()
    expect(wrapper.findComponent(QTable).props('rows')).toHaveLength(1)
    wrapper.unmount()
  })
})
