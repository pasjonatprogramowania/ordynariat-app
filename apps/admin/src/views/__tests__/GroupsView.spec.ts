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
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import i18n from '@/i18n'
import GroupsView from '../GroupsView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    groups: { list: vi.fn(), remove: vi.fn(), assignParticipants: vi.fn() },
    participants: { listPage: vi.fn() },
  },
}))

vi.mock('@/stores/adminSession', () => ({ useAdminSessionStore: () => ({}), adminRepos: repos }))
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

async function mountGroups() {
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

describe('GroupsView - multi-select', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    vi.mocked(Notify.create).mockClear()
    repos.groups.list.mockReset()
    repos.groups.remove.mockReset()
    repos.groups.assignParticipants.mockReset()
    repos.participants.listPage.mockReset()
    repos.groups.list.mockResolvedValue({ ok: true, data: [group('g1', 'Grupa A'), group('g2', 'Grupa B')] })
    repos.participants.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    repos.groups.remove.mockResolvedValue({ ok: true })
    repos.groups.assignParticipants.mockResolvedValue({ ok: true, data: { updated: 0 } })
  })

  it('tabela ma selection multiple', async () => {
    const wrapper = await mountGroups()
    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze', async () => {
    const wrapper = await mountGroups()
    const selectAll = wrapper.findComponent('[data-testid="admin-groups-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain('Zaznacz wszystkie')
    await selectAll.findComponent(QCheckbox).setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('karta ma checkbox zaznaczenia', async () => {
    const wrapper = await mountGroups()
    expect(wrapper.findAllComponents(QCheckbox).length).toBeGreaterThanOrEqual(3)
  })

  it('desktopowe akcje mają podpisy tekstowe', async () => {
    const wrapper = await mountGroups()
    expect(wrapper.html()).toContain('Edytuj')
  })

  it('przeładowanie po usunięciu pojedynczym czyści zaznaczenie', async () => {
    const wrapper = await mountGroups()
    await wrapper
      .findComponent('[data-testid="admin-groups-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
    // Usunięcie pojedynczej grupy kończy się przeładowaniem listy (fetchAll czyści selection).
    const singleDelete = wrapper.findAll('button').find((button) => button.text() === 'Usuń')
    expect(singleDelete).toBeDefined()
    await singleDelete?.trigger('click')
    await flushPromises()
    const confirm = Array.from(document.body.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Usuń',
    ) as HTMLElement | undefined
    expect(confirm).toBeDefined()
    confirm?.click()
    await flushPromises()
    expect(repos.groups.remove).toHaveBeenCalledWith('g1')
    expect(repos.groups.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  async function confirmBulkInBody(): Promise<void> {
    await flushPromises()
    const confirm = document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()
  }

  it('pasek akcji usuwa po dialogu z liczbą (bez expectedUpdatedAt)', async () => {
    const wrapper = await mountGroups()
    await wrapper
      .findComponent('[data-testid="admin-groups-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const bar = wrapper.find('[data-testid="bulk-bar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('Zaznaczono 2')
    await bar.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('2')
    await confirmBulkInBody()
    expect(repos.groups.remove).toHaveBeenCalledTimes(2)
    expect(repos.groups.remove).toHaveBeenCalledWith('g1')
    expect(repos.groups.remove).toHaveBeenCalledWith('g2')
    // Bez członków nie ma przenosin.
    expect(repos.groups.assignParticipants).not.toHaveBeenCalled()
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(repos.groups.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('negatywny: częściowy błąd usuwa resztę, zgłasza failed i czyści zaznaczenie', async () => {
    repos.groups.remove.mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })
    const wrapper = await mountGroups()
    await wrapper
      .findComponent('[data-testid="admin-groups-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await confirmBulkInBody()
    expect(repos.groups.remove).toHaveBeenCalledTimes(2)
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(repos.groups.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })
})
