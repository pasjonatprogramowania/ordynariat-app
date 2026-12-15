import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QItem, QItemLabel, QItemSection, QList, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import ContactsView from '../ContactsView.vue'

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const quasarComponents = { QBanner, QBtn, QItem, QItemLabel, QItemSection, QList }

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    people: { listPage: vi.fn(), update: vi.fn() },
  },
}))

const { sessionState } = vi.hoisted(() => ({
  sessionState: { canEdit: true, isStaff: true },
}))

/** Reaktywny kontekst: zmiana `activeId` w teście uruchamia watch w widoku, jak przełączenie pielgrzymki w panelu. */
const ctxStore = reactive(contextState)

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ctxStore,
}))

const person = (id: string, name: string) => ({
  id,
  pilgrimage: 'p1',
  name,
  role: 'Duszpasterz',
  phone: '+48 600 000 000',
  email: 'kontakt@example.com',
  notes: '',
  sortOrder: 1,
  updatedAt: '2026-01-01T10:00:00.000Z',
})

async function mountView(mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(ContactsView, {
    global: {
      plugins: [Quasar, i18n],
      components: quasarComponents,
      stubs: { PersonFormDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('ContactsView - kontakty pielgrzymki', () => {
  beforeEach(() => {
    contextState.activeId = 'p1'
    sessionState.canEdit = true
    repos.people.listPage.mockReset()
    repos.people.update.mockReset().mockResolvedValue({ ok: true, data: person('c1', 'Ks. Jan') })
    repos.people.listPage.mockResolvedValue({
      ok: true,
      data: { items: [person('c1', 'Ks. Jan')], totalItems: 1 },
    })
  })

  it('pokazuje kontakty aktywnej pielgrzymki z telefonem i e-mailem', async () => {
    const wrapper = await mountView('edit')
    expect(repos.people.listPage).toHaveBeenCalledWith('p1', expect.anything())
    const row = wrapper.find('[data-testid="admin-contacts-item-c1"]')
    expect(row.text()).toContain('Ks. Jan')
    expect(row.text()).toContain('+48 600 000 000')
    expect(row.text()).toContain('kontakt@example.com')
  })

  it('w trybie edycji przycisk dodania otwiera formularz osoby bez wybranego kontaktu', async () => {
    const wrapper = await mountView('edit')
    await wrapper.find('[data-testid="admin-contacts-add"]').trigger('click')
    const dialog = wrapper.findComponent({ name: 'PersonFormDialog' })
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.props('person')).toBeFalsy()
    expect(dialog.props('pilgrimageId')).toBe('p1')
    expect(dialog.props('lockTarget')).toBe(true)
  })

  it('w trybie edycji „Edytuj" przekazuje wybrany kontakt do formularza', async () => {
    const wrapper = await mountView('edit')
    await wrapper.find('[data-testid="admin-contacts-edit-c1"]').trigger('click')
    const dialog = wrapper.findComponent({ name: 'PersonFormDialog' })
    expect(dialog.props('modelValue')).toBe(true)
    expect(dialog.props('person')).toMatchObject({ id: 'c1', name: 'Ks. Jan' })
  })

  it('w trybie podglądu nie ma dodawania ani edycji kontaktów', async () => {
    const wrapper = await mountView('preview')
    expect(wrapper.find('[data-testid="admin-contacts-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-contacts-edit-c1"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-contacts-item-c1"]').exists()).toBe(true)
  })

  it('bez kontaktów pokazuje stan pusty', async () => {
    repos.people.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0 } })
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-contacts-empty"]').exists()).toBe(true)
  })

  it('po przełączeniu pielgrzymki kontakty poprzedniej nie zostają i nie da się ich edytować', async () => {
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-contacts-item-c1"]').exists()).toBe(true)
    repos.people.listPage.mockImplementation(() => new Promise(() => undefined))
    ctxStore.activeId = 'p2'
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-contacts-item-c1"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-contacts-edit-c1"]').exists()).toBe(false)
  })

  it('gdy pielgrzymka zostanie wyczyszczona, odpowiedź wcześniejszego ładowania nie wraca na listę', async () => {
    const wrapper = await mountView('edit')
    let resolveStale: (value: unknown) => void = () => undefined
    repos.people.listPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStale = resolve
        }),
    )
    ctxStore.activeId = 'p2'
    await flushPromises()
    ctxStore.activeId = ''
    await flushPromises()
    resolveStale({ ok: true, data: { items: [person('c9', 'Stara osoba')] } })
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-contacts-item-c9"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('gdy ładowanie nowej pielgrzymki się nie uda, kontakty poprzedniej nie zostają na liście', async () => {
    const wrapper = await mountView('edit')
    repos.people.listPage.mockResolvedValue({ ok: false, error: { message: 'Brak dostępu' } })
    ctxStore.activeId = 'p2'
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-contacts-item-c1"]').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').text()).toContain('Brak dostępu')
  })

  it('opiekun bez prawa edycji widzi kontakty tylko do odczytu', async () => {
    sessionState.canEdit = false
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-contacts-item-c1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-contacts-add"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-contacts-edit-c1"]').exists()).toBe(false)
  })

  it('przesunięcie kontaktu strzałką zapisuje spójne sortOrder', async () => {
    repos.people.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...person('c1', 'Ks. Jan'), sortOrder: 0 },
          { ...person('c2', 'Ks. Piotr'), sortOrder: 1 },
        ],
        totalItems: 2,
      },
    })
    const wrapper = await mountView('edit')
    await wrapper.find('[data-testid="admin-contacts-reorder-up-c2"]').trigger('click')
    await flushPromises()

    expect(repos.people.update).toHaveBeenCalledWith(
      'c2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-01-01T10:00:00.000Z' },
    )
    expect(repos.people.update).toHaveBeenCalledWith(
      'c1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-01-01T10:00:00.000Z' },
    )
    wrapper.unmount()
  })
})
