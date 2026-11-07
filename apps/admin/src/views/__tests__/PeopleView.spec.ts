import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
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
import PeopleView from '../PeopleView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: { people: { list: vi.fn(), remove: vi.fn() } },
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

const person = (id: string, name: string) => ({
  id,
  pilgrimage: 'p1',
  name,
  role: 'Medyk',
  phone: '+48 000 000 000',
  email: 'a@example.com',
})

async function mountPeople() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/p/:id/osoby', name: 'admin-people', component: PeopleView }],
  })
  await router.push('/p/p1/osoby')
  await router.isReady()
  const wrapper = mount(PeopleView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('PeopleView - multi-select', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    vi.mocked(Notify.create).mockClear()
    repos.people.list.mockReset()
    repos.people.remove.mockReset()
    repos.people.list.mockResolvedValue({
      ok: true,
      data: [person('s1', 'Anna Nowak'), person('s2', 'Jan Kowalski')],
    })
    repos.people.remove.mockResolvedValue({ ok: true })
  })

  it('tabela ma selection multiple', async () => {
    const wrapper = await mountPeople()
    expect(wrapper.findComponent(QTable).props('selection')).toBe('multiple')
  })

  it('select-all zaznacza załadowane wiersze', async () => {
    const wrapper = await mountPeople()
    const selectAll = wrapper.findComponent('[data-testid="admin-people-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain('Zaznacz wszystkie')
    await selectAll.findComponent(QCheckbox).setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
  })

  it('karta ma checkbox zaznaczenia', async () => {
    const wrapper = await mountPeople()
    expect(wrapper.findAllComponents(QCheckbox).length).toBeGreaterThanOrEqual(3)
  })

  it('desktopowe akcje mają podpisy tekstowe', async () => {
    const wrapper = await mountPeople()
    expect(wrapper.html()).toContain('Edytuj')
  })

  it('pojedyncze usunięcie wyrzuca rekord z zaznaczenia', async () => {
    const wrapper = await mountPeople()
    await wrapper
      .findComponent('[data-testid="admin-people-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)
    // Usunięcie pojedynczej osoby usuwa ją też z zaznaczenia (bez martwych id).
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
    expect(repos.people.remove).toHaveBeenCalledWith('s1')
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(1)
  })

  async function confirmBulkInBody(): Promise<void> {
    await flushPromises()
    const confirm = document.body.querySelector('[data-testid="bulk-delete-confirm"]') as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()
  }

  it('pasek akcji usuwa po dialogu z liczbą (bez expectedUpdatedAt)', async () => {
    const wrapper = await mountPeople()
    await wrapper
      .findComponent('[data-testid="admin-people-select-all"]')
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
    expect(repos.people.remove).toHaveBeenCalledTimes(2)
    expect(repos.people.remove).toHaveBeenCalledWith('s1')
    expect(repos.people.remove).toHaveBeenCalledWith('s2')
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(repos.people.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('negatywny: częściowy błąd usuwa resztę, zgłasza failed i czyści zaznaczenie', async () => {
    repos.people.remove.mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })
    const wrapper = await mountPeople()
    await wrapper
      .findComponent('[data-testid="admin-people-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    await flushPromises()
    await wrapper.find('[data-testid="bulk-delete"]').trigger('click')
    await confirmBulkInBody()
    expect(repos.people.remove).toHaveBeenCalledTimes(2)
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(repos.people.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })
})
