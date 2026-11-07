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
import ImportDialog from '@/components/ImportDialog.vue'
import PeopleView from '../PeopleView.vue'

const { contextState, repos } = vi.hoisted(() => ({
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: { people: { list: vi.fn(), listPage: vi.fn(), remove: vi.fn(), create: vi.fn() } },
}))

vi.mock('@/stores/adminSession', () => ({ useAdminSessionStore: () => ({}), adminRepos: repos }))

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
    repos.people.listPage.mockReset()
    repos.people.remove.mockReset()
    repos.people.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [person('s1', 'Anna Nowak'), person('s2', 'Jan Kowalski')],
        totalItems: 2,
        page: 1,
      },
    })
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
    expect(repos.people.listPage).toHaveBeenCalledTimes(2)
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
    expect(repos.people.listPage).toHaveBeenCalledTimes(2)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })
})

describe('PeopleView - import CSV', () => {
  const goodRow = {
    name: 'Anna Nowak',
    role: 'Medyk',
    phone: '+48 000 000 000',
    email: 'anna.nowak@example.com',
    notes: 'Alergia na orzechy',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.people.list.mockReset()
    repos.people.listPage.mockReset()
    repos.people.create.mockReset()
    repos.people.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    repos.people.list.mockResolvedValue({ ok: true, data: [] })
    repos.people.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountPeople()
    await wrapper.find('[data-testid="admin-people-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['name', 'role', 'phone', 'email', 'notes'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountPeople()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.phone).toBe('telefon (min. 6 znaków)')
    expect(byKey.email).toBe('e-mail')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountPeople()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ name: '', role: '', phone: '', email: 'zly-email', notes: '' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountPeople()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.people.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.people.create).toHaveBeenCalledWith(
      expect.objectContaining({ pilgrimage: 'p1', name: 'Anna Nowak' }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.people.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})

describe('PeopleView - eksport CSV', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(Notify.create).mockClear()
    repos.people.list.mockReset()
    repos.people.listPage.mockReset()
    repos.people.create.mockReset()
    repos.people.listPage.mockResolvedValue({
      ok: true,
      data: { items: [person('s1', 'Anna Nowak')], totalItems: 1, page: 1 },
    })
    repos.people.list.mockResolvedValue({ ok: true, data: [person('s1', 'Anna Nowak')] })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountPeople()

    await wrapper.find('[data-testid="admin-people-export"]').trigger('click')
    await flushPromises()

    expect(repos.people.list).toHaveBeenCalledWith('p1', expect.objectContaining({ page: 1, perPage: 500 }))
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^osoby-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(5)
    expect(csv).toContain('Anna Nowak')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    const wrapper = await mountPeople()
    repos.people.list.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-people-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
