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
import ImportDialog from '@/components/ImportDialog.vue'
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
      contentUsage: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    participants: { listPage: vi.fn() },
    users: {
      listPage: vi.fn().mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } }),
    },
    // GroupFeaturesDialog (#582) wczytuje pozycje danych grupy po otwarciu.
    driveLinks: { list: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
    recordings: { listCategories: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
    news: {
      listPage: vi.fn().mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } }),
    },
    planDays: { list: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true, user: null }),
  adminRepos: repos,
}))

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv: vi.fn(async () => true) }
})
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
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await mountGroups()
    await wrapper
      .findComponent('[data-testid="admin-groups-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const table = wrapper.find('[data-testid="admin-groups-list"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const selectAll = wrapper.find('[data-testid="admin-groups-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const bulk = wrapper.find('[data-testid="bulk-bar"]')
    expect(bulk.exists()).toBe(true)
    expect(bulk.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    wrapper.unmount()
  })
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    vi.mocked(Notify.create).mockClear()
    repos.groups.list.mockReset()
    repos.groups.listPage.mockReset()
    repos.groups.remove.mockReset()
    repos.groups.assignParticipants.mockReset()
    repos.groups.contentUsage.mockReset()
    repos.groups.contentUsage.mockResolvedValue({ ok: true, data: { total: 0, chatMessages: 0, counts: {} } })
    repos.participants.listPage.mockReset()
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: { items: [group('g1', 'Grupa A'), group('g2', 'Grupa B')], totalItems: 2, page: 1 },
    })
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

  it('akcja „Funkcje” otwiera dialog funkcji grupy; karta pokazuje liczbę wyłączonych (ADR-0093)', async () => {
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [{ ...group('g1', 'Grupa A'), disabledFeatures: ['chat', 'msza'] }, group('g2', 'Grupa B')],
        totalItems: 2,
        page: 1,
      },
    })
    const wrapper = await mountGroups()
    expect(wrapper.find('[data-testid="admin-group-features-count-g1"]').text()).toContain('2')
    expect(wrapper.find('[data-testid="admin-group-features-count-g2"]').text()).toContain('Wszystkie')
    await wrapper.find('[data-testid="admin-group-features-g1"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="admin-group-features"]')).not.toBeNull()
    wrapper.unmount()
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
    expect(repos.groups.listPage).toHaveBeenCalledTimes(2)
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
    expect(repos.groups.listPage).toHaveBeenCalledTimes(2)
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
    expect(repos.groups.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('etykiety opiekunów pobiera tylko z aktywnej pielgrzymki (przypisani lub bez przypisania)', async () => {
    const wrapper = await mountGroups()
    expect(repos.users.listPage).toHaveBeenCalled()
    const call = repos.users.listPage.mock.calls[0]?.[0] as { filter: string }
    expect(call.filter).toContain('role = "opiekun"')
    expect(call.filter).toContain('(assigned_pilgrimage = "p1" || assigned_pilgrimage = "")')
    wrapper.unmount()
  })

  // #967: usuwanie grupy z treściami
  const blocked = {
    ok: true,
    data: { total: 3, chatMessages: 0, counts: { news: 2, plan_days: 1, events: 0 } },
  }
  const confirmButton = () =>
    document.body.querySelector('[data-testid="group-delete-confirm"]') as HTMLButtonElement

  it('pokazuje liczbę treści i blokuje usunięcie bez przenoszenia uczestników', async () => {
    repos.groups.contentUsage.mockResolvedValue(blocked)
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [{ id: 'u1', group: 'g1' }], totalItems: 1, page: 1 },
    })
    const wrapper = await mountGroups()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Usuń')
      ?.trigger('click')
    await flushPromises()
    expect(repos.groups.contentUsage).toHaveBeenCalledWith(['g1'])
    expect(document.body.textContent).toContain('treści widoczne tylko dla usuwanych grup: 3')
    expect(document.body.textContent).toContain('aktualności: 2, dni planu: 1')
    confirmButton().click()
    await flushPromises()
    expect(repos.groups.assignParticipants).not.toHaveBeenCalled()
    expect(repos.groups.remove).not.toHaveBeenCalled()
  })

  it('usuwanie zbiorcze pyta o wszystkie zaznaczone i też blokuje', async () => {
    repos.groups.contentUsage.mockResolvedValue(blocked)
    const wrapper = await mountGroups()
    await wrapper
      .findComponent('[data-testid="admin-groups-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    expect(repos.groups.contentUsage).toHaveBeenCalledWith(['g1', 'g2'])
    expect(document.body.textContent).toContain('aktualności: 2')
    ;(document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(repos.groups.remove).not.toHaveBeenCalled()
  })

  it('ostrzega o wiadomościach czatu, a błąd sprawdzenia blokuje usunięcie', async () => {
    repos.groups.contentUsage.mockResolvedValue({ ok: true, data: { total: 0, chatMessages: 4, counts: {} } })
    const wrapper = await mountGroups()
    const open = () =>
      wrapper
        .findAll('button')
        .find((button) => button.text() === 'Usuń')
        ?.trigger('click')
    await open()
    await flushPromises()
    expect(document.body.textContent).toContain('wiadomości: 4')

    repos.groups.contentUsage.mockResolvedValue({ ok: false, error: { message: 'Brak sieci' } })
    confirmButton().click()
    await flushPromises()
    expect(repos.groups.remove).not.toHaveBeenCalled()
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ message: 'Brak sieci' }))
  })
})

describe('GroupsView - import CSV', () => {
  const goodRow = {
    name: 'Grupa 1',
    leaderName: 'Jan Kowalski',
    leaderPhone: '+48 000 000 000',
    capacity: '20',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.groups.list.mockReset()
    repos.groups.listPage.mockReset()
    repos.groups.create.mockReset()
    repos.participants.listPage.mockReset()
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
    repos.groups.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountGroups()
    await wrapper.find('[data-testid="admin-groups-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['name', 'leaderName', 'leaderPhone', 'capacity'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountGroups()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.leaderPhone).toBe('telefon (min. 6 znaków)')
    expect(byKey.capacity).toBe('liczba')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountGroups()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ name: '', leaderName: '', leaderPhone: '', capacity: '' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountGroups()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.groups.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.groups.create).toHaveBeenCalledWith(
      // G1: kolor nadaje aplikacja (kolejny wolny z palety), nie plik CSV.
      expect.objectContaining({ pilgrimage: 'p1', name: 'Grupa 1', capacity: 20, color: expect.any(String) }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.groups.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})

describe('GroupsView - eksport CSV', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(Notify.create).mockClear()
    repos.groups.list.mockReset()
    repos.groups.listPage.mockReset()
    repos.participants.listPage.mockReset()
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: { items: [group('g1', 'Grupa 1')], totalItems: 1, page: 1 },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [group('g1', 'Grupa 1')] })
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountGroups()

    await wrapper.find('[data-testid="admin-groups-export"]').trigger('click')
    await flushPromises()

    expect(repos.groups.list).toHaveBeenCalledWith('p1', expect.objectContaining({ page: 1, perPage: 500 }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^grupy-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(4)
    expect(csv).toContain('Grupa 1')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    const wrapper = await mountGroups()
    repos.groups.list.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-groups-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('zmiana kolejności grup przez ReorderDialog zapisuje spójne sortOrder', async () => {
    repos.groups.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...group('g1', 'Grupa 1'), sortOrder: 0, updatedAt: '2026-12-01T00:00:00Z' },
          { ...group('g2', 'Grupa 2'), sortOrder: 1, updatedAt: '2026-12-01T00:00:00Z' },
        ],
        totalItems: 2,
        page: 1,
      },
    })
    repos.groups.update.mockResolvedValue({ ok: true, data: group('g1', 'Grupa 1') })
    const wrapper = await mountGroups()

    await wrapper.find('[data-testid="admin-groups-reorder-open"]').trigger('click')
    await flushPromises()
    ;(document.body.querySelector('[data-testid="reorder-dialog-up-g2"]') as HTMLElement | null)?.click()
    await flushPromises()
    ;(document.body.querySelector('[data-testid="reorder-dialog-save"]') as HTMLElement | null)?.click()
    await flushPromises()

    expect(repos.groups.update).toHaveBeenCalledWith(
      'g2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    expect(repos.groups.update).toHaveBeenCalledWith(
      'g1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    wrapper.unmount()
  })
})
