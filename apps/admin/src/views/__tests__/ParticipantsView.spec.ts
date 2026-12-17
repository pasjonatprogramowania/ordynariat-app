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
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import i18n from '@/i18n'
import AssignParticipantsDialog from '@/components/groups/AssignParticipantsDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import ParticipantsView from '../ParticipantsView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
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
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true, user: null }),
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

const participant = (id: string, firstName: string, lastName: string) => ({
  id,
  pilgrimage: 'p1',
  firstName,
  lastName,
  status: 'confirmed',
  group: null,
  phone: '+48 000 000 000',
  email: `${id}@example.com`,
  createdAt: '2024-01-01T00:00:00Z',
})

async function mountParticipants() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/pielgrzymki/:id/uczestnicy', name: 'admin-participants', component: ParticipantsView },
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

describe('ParticipantsView - multi-select', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await mountParticipants()
    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const table = wrapper.find('[data-testid="admin-participants-table"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const selectAll = wrapper.find('[data-testid="admin-participants-select-all"]')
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
    repos.participants.listPage.mockReset()
    repos.participants.remove.mockReset()
    repos.groups.list.mockReset()
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [participant('s1', 'Anna', 'Nowak'), participant('s2', 'Jan', 'Kowalski')],
        totalItems: 2,
        page: 1,
      },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    repos.participants.remove.mockResolvedValue({ ok: true })
  })

  it('tabela ma selection multiple', async () => {
    const wrapper = await mountParticipants()
    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze', async () => {
    const wrapper = await mountParticipants()
    const selectAll = wrapper.findComponent('[data-testid="admin-participants-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain('Zaznacz wszystkie')
    await selectAll.findComponent(QCheckbox).setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('checkbox karty zaznacza pojedynczy wiersz i pokazuje pasek', async () => {
    const wrapper = await mountParticipants()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(false)
    const cards = wrapper.findAllComponents(QCheckbox)
    expect(cards.length).toBeGreaterThanOrEqual(3)
    const secondCard = cards[1]
    expect(secondCard).toBeDefined()
    await secondCard?.setValue(true)
    await flushPromises()
    const bar = wrapper.find('[data-testid="bulk-bar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('Zaznaczono 1')
  })

  it('resetuje zaznaczenie po przeładowaniu (filtr)', async () => {
    const wrapper = await mountParticipants()
    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
    await wrapper.findComponent(QInput).setValue('Nowak')
    await new Promise((r) => setTimeout(r, 450))
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
    expect(repos.participants.listPage).toHaveBeenCalledTimes(2)
  })

  it('bulk-assign wpina się w istniejący dialog przypisania', async () => {
    const wrapper = await mountParticipants()
    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(AssignParticipantsDialog).props('modelValue')).toBe(true)
    expect(wrapper.findComponent(AssignParticipantsDialog).props('participantIds')).toHaveLength(2)
  })

  async function confirmBulkInBody(): Promise<void> {
    await flushPromises()
    const confirm = document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()
  }

  it('pasek akcji usuwa po dialogu z liczbą (bez expectedUpdatedAt)', async () => {
    const wrapper = await mountParticipants()
    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const bar = wrapper.find('[data-testid="bulk-bar"]')
    expect(bar.text()).toContain('Zaznaczono 2')
    await bar.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('2')
    await confirmBulkInBody()
    expect(repos.participants.remove).toHaveBeenCalledTimes(2)
    expect(repos.participants.remove).toHaveBeenCalledWith('s1')
    expect(repos.participants.remove).toHaveBeenCalledWith('s2')
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(repos.participants.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('negatywny: częściowy błąd usuwa resztę, zgłasza failed i czyści zaznaczenie', async () => {
    repos.participants.remove.mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })
    const wrapper = await mountParticipants()
    await wrapper
      .findComponent('[data-testid="admin-participants-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await confirmBulkInBody()
    expect(repos.participants.remove).toHaveBeenCalledTimes(2)
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(repos.participants.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('desktopowe akcje mają podpisy tekstowe', async () => {
    const wrapper = await mountParticipants()
    expect(wrapper.html()).toContain('Otwórz')
  })
})

describe('ParticipantsView - import CSV', () => {
  const goodRow = {
    firstName: 'Jan',
    lastName: 'Kowalski',
    email: 'jan.kowalski@example.com',
    phone: '+48 000 000 000',
    militaryUnit: '1 Brygada Pancerna',
    rank: 'kapral',
    position: 'dowódca drużyny',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.participants.listPage.mockReset()
    repos.participants.create.mockReset()
    repos.groups.list.mockReset()
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    repos.participants.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountParticipants()
    await wrapper.find('[data-testid="admin-participants-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual([
      'firstName',
      'lastName',
      'email',
      'phone',
      'militaryUnit',
      'rank',
      'position',
      'group',
    ])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountParticipants()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.firstName).toBe('tekst')
    expect(byKey.lastName).toBe('tekst')
    expect(byKey.email).toBe('e-mail')
    expect(byKey.phone).toBe('telefon (9 cyfr)')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountParticipants()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ firstName: '', lastName: 'K', email: 'zly', phone: '1' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountParticipants()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.participants.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.participants.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimageId: 'p1',
        firstName: 'Jan',
        lastName: 'Kowalski',
        email: 'jan.kowalski@example.com',
      }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.participants.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })

  it('G2: kolumna Grupa przypisuje uczestnika po nazwie grupy', async () => {
    repos.groups.list.mockResolvedValue({
      ok: true,
      data: [{ id: 'grp1', name: 'Grupa A' }],
    })
    const wrapper = await mountParticipants()
    const dialog = wrapper.findComponent(ImportDialog)
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow({ ...goodRow, group: 'grupa a' })
    expect(result.ok).toBe(true)
    expect(repos.participants.create).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'grp1' }))
    wrapper.unmount()
  })

  it('G2: nieznana grupa to błąd wiersza z czytelnym komunikatem', async () => {
    const wrapper = await mountParticipants()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    const message = validateRow({ ...goodRow, group: 'Nie ma takiej' })
    expect(message).toContain('Nie ma takiej')
    wrapper.unmount()
  })
})

describe('ParticipantsView - ręczne dodawanie', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.participants.listPage.mockReset()
    repos.groups.list.mockReset()
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [], totalItems: 0, page: 1 },
    })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
  })

  it('przycisk Dodaj jest w dolnym pasku utd-admin-bar', async () => {
    const wrapper = await mountParticipants()
    const bar = wrapper.find('.utd-admin-bar')
    expect(bar.exists()).toBe(true)
    const add = bar.find('[data-testid="admin-participants-add"]')
    expect(add.exists()).toBe(true)
    await add.trigger('click')
    await flushPromises()
    const { default: ParticipantCreateDialog } =
      await import('@/components/participants/ParticipantCreateDialog.vue')
    expect(wrapper.findComponent(ParticipantCreateDialog).props('modelValue')).toBe(true)
    wrapper.unmount()
  })

  it('brak duplikatu przycisku dodawania poza dolnym paskiem', async () => {
    const wrapper = await mountParticipants()
    const adds = wrapper.findAll('[data-testid="admin-participants-add"]')
    expect(adds).toHaveLength(1)
    expect(adds[0]?.element.closest('.utd-admin-bar')).not.toBeNull()
    wrapper.unmount()
  })

  it('sukces dialogu przeładowuje listę', async () => {
    const wrapper = await mountParticipants()
    const callsBefore = repos.participants.listPage.mock.calls.length
    const { default: ParticipantCreateDialog } =
      await import('@/components/participants/ParticipantCreateDialog.vue')
    wrapper.findComponent(ParticipantCreateDialog).vm.$emit('created', { id: 's9' })
    await flushPromises()
    expect(repos.participants.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})
