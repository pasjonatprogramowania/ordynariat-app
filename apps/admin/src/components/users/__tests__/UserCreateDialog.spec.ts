/**
 * UserCreateDialog: walidacja e-maila blokuje zapis, poprawny zapis woła
 * `users.create` i emituje `saved`, a opcja roli admin zależy od uprawnień.
 * Od ADR-0042 role to admin/opiekun (bez user); opiekun wymaga grupy.
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pilgrimage } from '@ordynariat/shared'
import UserCreateDialog from '../UserCreateDialog.vue'

const mocks = vi.hoisted(() => ({ create: vi.fn(), groupsList: vi.fn() }))

vi.mock('@/stores/adminSession', () => {
  const repos = { users: { create: mocks.create }, groups: { list: mocks.groupsList } }
  return {
    useAdminSessionStore: () => ({ repos }),
    adminRepos: repos,
  }
})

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
        roles: { user: 'pielgrzym', admin: 'organizator' },
      },
      validation: { email: 'Podaj poprawny adres e-mail.' },
      common: { cancel: 'Anuluj', add: 'Dodaj', error: 'Błąd', saved: 'Zapisano zmiany.' },
    },
  },
})

const pilgrimages = [{ id: 'p1', name: 'Pielgrzymka A' }] as unknown as Pilgrimage[]

const mountDialog = (canGrantAdmin = false) =>
  mount(UserCreateDialog, {
    props: { modelValue: true, pilgrimages, pilgrimageId: 'p1', canGrantAdmin },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
    attachTo: document.body,
  })

type Wrapper = ReturnType<typeof mountDialog>

const inputs = (wrapper: Wrapper) => wrapper.findAllComponents(QInput)
const selects = (wrapper: Wrapper) => wrapper.findAllComponents(QSelect)
const saveButton = (wrapper: Wrapper) =>
  wrapper
    .findAllComponents(QBtn)
    .find((button) => button.attributes('data-testid') === 'admin-user-create-save')

afterEach(() => {
  document.body.innerHTML = ''
  mocks.create.mockReset()
  mocks.groupsList.mockReset()
})

describe('UserCreateDialog', () => {
  it('zły adres pokazuje błąd na polu i nie woła API', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('nie-email')
    await flushPromises()

    const save = saveButton(wrapper)
    expect(save).toBeDefined()
    await save?.trigger('click')
    await flushPromises()

    expect(mocks.create).not.toHaveBeenCalled()
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(inputs(wrapper)[0]?.props('error')).toBe(true)
    expect(String(inputs(wrapper)[0]?.props('errorMessage'))).toContain('Podaj poprawny adres e-mail.')

    wrapper.unmount()
  })

  it('poprawny adres woła jedno create opiekuna z grupą i emituje saved', async () => {
    mocks.groupsList.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa 1' }] })
    mocks.create.mockResolvedValue({ ok: true, data: { id: 'u9' } })
    const wrapper = mountDialog()
    // Otwarcie po montażu - watcher ładuje grupy (jak w realnym użyciu).
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('n@example.com')
    await inputs(wrapper)[1]?.setValue('Nowa Osoba')
    await flushPromises()
    const groupSelect = selects(wrapper).find((select) =>
      ((select.props('options') as Array<{ value: string }>) ?? []).some((option) =>
        String(option.value).startsWith('g'),
      ),
    )
    await groupSelect?.setValue('g1')
    await flushPromises()

    await saveButton(wrapper)?.trigger('click')
    await flushPromises()

    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledWith({
      email: 'n@example.com',
      name: 'Nowa Osoba',
      role: 'opiekun',
      assignedPilgrimage: 'p1',
      guardianGroup: 'g1',
    })
    expect(wrapper.emitted('saved')).toHaveLength(1)

    wrapper.unmount()
  })

  it('negatywny: bez uprawnień rola admin jest niedostępna, z uprawnieniami — dostępna', async () => {
    const plain = mountDialog(false)
    await flushPromises()
    const plainOptions = selects(plain)[0]?.props('options') as unknown[]
    expect(plainOptions).toHaveLength(1)
    plain.unmount()

    const superadmin = mountDialog(true)
    await flushPromises()
    const superOptions = selects(superadmin)[0]?.props('options') as unknown[]
    expect(superOptions).toHaveLength(2)
    superadmin.unmount()
  })
})
