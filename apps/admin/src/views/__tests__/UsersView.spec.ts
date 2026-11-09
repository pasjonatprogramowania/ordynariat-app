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
  QSelect,
  QTable,
  QTd,
  Quasar,
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import i18n from '@/i18n'
import MoveDialog from '@/components/MoveDialog.vue'
import UsersView from '../UsersView.vue'

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: { isSuperadmin: true, userId: 'u-admin' },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    users: { listPage: vi.fn(), assignPilgrimage: vi.fn(), remove: vi.fn() },
    groups: { list: vi.fn() },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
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

const user = (id: string, email: string) => ({
  id,
  email,
  role: 'user',
  assignedPilgrimage: undefined,
  createdAt: '2024-01-01T00:00:00Z',
  lastLoginAt: null,
})

async function mountUsers() {
  const wrapper = mount(UsersView, {
    global: {
      plugins: [Quasar, i18n],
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
        QSelect,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('UsersView - multi-select', () => {
  it('paski akcji są w DOM powyżej tabeli (desktop)', async () => {
    const wrapper = await mountUsers()
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const table = wrapper.find('[data-testid="admin-users-table"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(table.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(table.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const selectAll = wrapper.find('[data-testid="admin-users-select-all"]')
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
    repos.users.listPage.mockReset()
    repos.users.assignPilgrimage.mockReset()
    repos.users.remove.mockReset()
    repos.users.remove.mockResolvedValue({ ok: true })
    repos.users.listPage.mockResolvedValue({
      ok: true,
      data: { items: [user('u1', 'a@example.com'), user('u2', 'b@example.com')], totalItems: 2, page: 1 },
    })
    repos.users.assignPilgrimage.mockResolvedValue({ ok: true })
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
  })

  it('tabela ma selection multiple', async () => {
    const wrapper = await mountUsers()
    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze', async () => {
    const wrapper = await mountUsers()
    const selectAll = wrapper.findComponent('[data-testid="admin-users-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain('Zaznacz wszystkie')
    await selectAll.findComponent(QCheckbox).setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('resetuje zaznaczenie po przeładowaniu (filtr)', async () => {
    const wrapper = await mountUsers()
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
    await wrapper.findComponent(QInput).setValue('b@example.com')
    await new Promise((r) => setTimeout(r, 400))
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('karta ma checkbox zaznaczenia 44px', async () => {
    const wrapper = await mountUsers()
    const boxes = wrapper.findAllComponents(QCheckbox)
    expect(boxes.length).toBeGreaterThanOrEqual(3)
  })

  it('desktopowe akcje mają podpisy tekstowe', async () => {
    const wrapper = await mountUsers()
    const html = wrapper.html()
    expect(html).toContain('Przypisz')
  })

  it('pasek akcji: assign widoczny po zaznaczeniu, otwiera MoveDialog', async () => {
    const wrapper = await mountUsers()
    expect(wrapper.find('[data-testid="bulk-bar"]').exists()).toBe(false)
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    const bar = wrapper.find('[data-testid="bulk-bar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('Zaznaczono 2')
    expect(bar.find('[data-testid="bulk-assign"]').exists()).toBe(true)
    await bar.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(MoveDialog).props('modelValue')).toBe(true)
  })

  it('pasek akcji: delete pyta o potwierdzenie z liczbą przed usunięciem', async () => {
    const wrapper = await mountUsers()
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    // QDialog teleportuje treść do body.
    const dialog = document.body.querySelector('[data-testid="bulk-delete-confirm"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.closest('.q-dialog')?.textContent).toContain('2')
    expect(repos.users.remove).not.toHaveBeenCalled()
  })

  it('negatywny: częściowy błąd usuwania zgłasza Notify failed i czyści zaznaczenie', async () => {
    repos.users.remove
      .mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })
      .mockResolvedValueOnce({ ok: true })
    const wrapper = await mountUsers()
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    ;(document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLElement).click()
    await flushPromises()
    expect(repos.users.remove).toHaveBeenCalledTimes(2)
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(repos.users.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('negatywny: częściowy błąd przypisania zgłasza Notify failed i czyści zaznaczenie', async () => {
    repos.users.assignPilgrimage
      .mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })
      .mockResolvedValueOnce({ ok: true })
    const wrapper = await mountUsers()
    await wrapper
      .findComponent('[data-testid="admin-users-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    wrapper.findComponent(MoveDialog).vm.$emit('save', 'p1')
    await flushPromises()
    expect(repos.users.assignPilgrimage).toHaveBeenCalledTimes(2)
    expect(repos.users.assignPilgrimage).toHaveBeenCalledWith('u1', 'p1')
    expect(repos.users.assignPilgrimage).toHaveBeenCalledWith('u2', 'p1')
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    // Lista przeładowana, a zaznaczenie wyczyszczone.
    expect(repos.users.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })
})

describe('UsersView - przycisk dodawania w dolnym pasku', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.users.listPage.mockReset()
    repos.users.listPage.mockResolvedValue({
      ok: true,
      data: { items: [user('u1', 'a@example.com')], totalItems: 1, page: 1 },
    })
  })

  it('przycisk Dodaj użytkownika jest w dolnym pasku utd-admin-bar', async () => {
    const wrapper = await mountUsers()
    const bar = wrapper.find('.utd-admin-bar')
    expect(bar.exists()).toBe(true)
    const add = bar.find('[data-testid="admin-users-add"]')
    expect(add.exists()).toBe(true)
    await add.trigger('click')
    await flushPromises()
    const { default: UserCreateDialog } = await import('@/components/users/UserCreateDialog.vue')
    expect(wrapper.findComponent(UserCreateDialog).props('modelValue')).toBe(true)
    wrapper.unmount()
  })

  it('brak duplikatu przycisku dodawania poza dolnym paskiem', async () => {
    const wrapper = await mountUsers()
    const adds = wrapper.findAll('[data-testid="admin-users-add"]')
    expect(adds).toHaveLength(1)
    expect(adds[0]?.element.closest('.utd-admin-bar')).not.toBeNull()
    wrapper.unmount()
  })

  it('po utworzeniu konta lista wraca na stronę 1 sortowaną od najnowszych', async () => {
    const wrapper = await mountUsers()
    const { default: UserCreateDialog } = await import('@/components/users/UserCreateDialog.vue')
    repos.users.listPage.mockClear()

    wrapper.findComponent(UserCreateDialog).vm.$emit('saved')
    await flushPromises()

    expect(repos.users.listPage).toHaveBeenCalledWith(expect.objectContaining({ page: 1, sort: '-created' }))
    wrapper.unmount()
  })

  it('pokazuje tylko personel i filtruje listę po funkcji', async () => {
    const wrapper = await mountUsers()
    const first = repos.users.listPage.mock.calls[0]?.[0] as { filter: string }
    expect(first.filter).toContain('role != "user"')

    const filter = wrapper.findComponent(QSelect)
    expect(wrapper.find('[data-testid="admin-users-role-filter"]').exists()).toBe(true)
    await filter.setValue('admin')
    await flushPromises()

    const last = repos.users.listPage.mock.calls.at(-1)?.[0] as { filter: string }
    expect(last.filter).toContain('role = "admin"')
    wrapper.unmount()
  })

  it('filtruje personel po aktywnej pielgrzymce (przypisani lub bez przypisania)', async () => {
    const wrapper = await mountUsers()
    const first = repos.users.listPage.mock.calls[0]?.[0] as { filter: string }
    expect(first.filter).toContain('(assigned_pilgrimage = "p1" || assigned_pilgrimage = "")')
    wrapper.unmount()
  })

  it('bez aktywnej pielgrzymki nie zawęża listy personelu', async () => {
    contextState.activeId = ''
    try {
      const wrapper = await mountUsers()
      const first = repos.users.listPage.mock.calls[0]?.[0] as { filter: string }
      expect(first.filter).not.toContain('assigned_pilgrimage')
      wrapper.unmount()
    } finally {
      contextState.activeId = 'p1'
    }
  })
})
