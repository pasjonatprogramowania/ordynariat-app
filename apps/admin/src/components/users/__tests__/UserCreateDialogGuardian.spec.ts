/**
 * UserCreateDialog dla ADR-0042: wybór roli admin/opiekun (bez user),
 * wybór grupy widoczny tylko dla opiekuna, pojedyncze `users.create`
 * z rolą + grupą (serwer weryfikuje zakres, hook users-guard).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pilgrimage } from '@ordynariat/shared'
import UserCreateDialog from '../UserCreateDialog.vue'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  groupsList: vi.fn(),
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({}),
  adminRepos: {
    users: { create: mocks.create },
    groups: { list: mocks.groupsList },
  },
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      users: {
        email: 'E-mail',
        role: 'Rola',
        pilgrimage: 'Pielgrzymka',
        guardianGroup: 'Grupa',
        guardianGroupRequired: 'Wybierz grupę opiekuna.',
        roles: { admin: 'organizator', opiekun: 'opiekun' },
      },
      validation: { email: 'Podaj poprawny adres e-mail.' },
      common: { cancel: 'Anuluj', add: 'Dodaj', error: 'Błąd', saved: 'Zapisano zmiany.' },
    },
  },
})

const pilgrimages = [{ id: 'p1', name: 'Pielgrzymka A' }] as unknown as Pilgrimage[]

const mountDialog = (canGrantAdmin = true, startOpen = true) =>
  mount(UserCreateDialog, {
    props: { modelValue: startOpen, pilgrimages, pilgrimageId: 'p1', canGrantAdmin },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
    attachTo: document.body,
  })

type Wrapper = ReturnType<typeof mountDialog>

const inputs = (wrapper: Wrapper) => wrapper.findAllComponents(QInput)
const selects = (wrapper: Wrapper) => wrapper.findAllComponents(QSelect)
/** QSelect nie wystawia data-testid przez attributes() - rozróżniamy po opcjach. */
const roleSelect = (wrapper: Wrapper) => selects(wrapper)[0]
const groupSelect = (wrapper: Wrapper) =>
  selects(wrapper).find((select) =>
    ((select.props('options') as Array<{ value: string }>) ?? []).some((option) =>
      String(option.value).startsWith('g'),
    ),
  )
const saveButton = (wrapper: Wrapper) =>
  wrapper
    .findAllComponents(QBtn)
    .find((button) => button.attributes('data-testid') === 'admin-user-create-save')
/** Select pielgrzymki rozpoznajemy po opcji z id pielgrzymki (grupa ma id `g*`). */
const pilgrimageSelect = (wrapper: Wrapper) =>
  selects(wrapper).find((select) =>
    ((select.props('options') as Array<{ value: string }>) ?? []).some((option) => option.value === 'p1'),
  )

afterEach(() => {
  document.body.innerHTML = ''
  mocks.create.mockReset()
  mocks.groupsList.mockReset()
})

describe('UserCreateDialog - opiekun (ADR-0042)', () => {
  it('opcje roli to admin/opiekun, bez user', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [] })
    const wrapper = mountDialog(true)
    await flushPromises()

    const roleOptions = roleSelect(wrapper)?.props('options') as Array<{ value: string }>
    const values = roleOptions.map((option) => option.value)
    expect(values).toContain('admin')
    expect(values).toContain('opiekun')
    expect(values).not.toContain('user')

    wrapper.unmount()
  })

  it('bez uprawnień superadmina tylko opiekun', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [] })
    const wrapper = mountDialog(false)
    await flushPromises()

    const roleOptions = roleSelect(wrapper)?.props('options') as Array<{ value: string }>
    expect(roleOptions.map((option) => option.value)).toEqual(['opiekun'])

    wrapper.unmount()
  })

  it('wybór grupy widoczny tylko dla opiekuna', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
    const wrapper = mountDialog(true)
    await flushPromises()

    // Domyślnie admin - brak selecta grupy.
    expect(groupSelect(wrapper)).toBeUndefined()

    await roleSelect(wrapper)?.setValue('opiekun')
    await flushPromises()
    expect(groupSelect(wrapper)).toBeDefined()
    expect(mocks.groupsList).toHaveBeenCalledWith('p1', expect.objectContaining({ perPage: 100 }))

    wrapper.unmount()
  })

  it('opiekun z grupą: jedno wywołanie create z rolą i grupą, saved', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
    mocks.create.mockResolvedValue({ ok: true, data: { id: 'u9' } })
    // Montaż zamkniętego dialogu i otwarcie - jak w realnym użyciu (watcher ładuje grupy).
    const wrapper = mountDialog(false, false)
    await flushPromises()
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('opiekun@example.com')
    await flushPromises()
    await groupSelect(wrapper)?.setValue('g1')
    await flushPromises()
    await saveButton(wrapper)?.trigger('click')
    await flushPromises()

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'opiekun@example.com',
        role: 'opiekun',
        assignedPilgrimage: 'p1',
        guardianGroup: 'g1',
      }),
    )
    expect(wrapper.emitted('saved')).toHaveLength(1)

    wrapper.unmount()
  })

  it('wybór pielgrzymki ukryty dla opiekuna, widoczny dla admina', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
    const opiekun = mountDialog(false)
    await flushPromises()
    expect(pilgrimageSelect(opiekun)).toBeUndefined()
    opiekun.unmount()

    const admin = mountDialog(true)
    await flushPromises()
    expect(pilgrimageSelect(admin)).toBeDefined()
    admin.unmount()
  })

  it('negatywny: opiekun bez grupy nie woła API', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
    const wrapper = mountDialog(false)
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('opiekun@example.com')
    await flushPromises()
    await saveButton(wrapper)?.trigger('click')
    await flushPromises()

    expect(mocks.create).not.toHaveBeenCalled()
    expect(wrapper.emitted('saved')).toBeUndefined()

    wrapper.unmount()
  })

  it('admin: create z rolą admin, bez update guardian_group', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [] })
    mocks.create.mockResolvedValue({ ok: true, data: { id: 'u7' } })
    const wrapper = mountDialog(true)
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('admin@example.com')
    await flushPromises()
    await saveButton(wrapper)?.trigger('click')
    await flushPromises()

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'admin@example.com', role: 'admin' }),
    )
    expect(wrapper.emitted('saved')).toHaveLength(1)

    wrapper.unmount()
  })
})
