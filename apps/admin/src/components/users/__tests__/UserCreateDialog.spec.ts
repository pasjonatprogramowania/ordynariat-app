/**
 * UserCreateDialog: walidacja e-maila blokuje zapis, poprawny zapis woła
 * `users.create` i emituje `saved`, a opcje funkcji zależą od uprawnień.
 * ADR-0046: panel zakłada wyłącznie personel (opiekun, admin dla superadmina).
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
        createNameLabel: 'Imię i nazwisko (opcjonalnie)',
        createHint: 'Konto aktywuje się pierwszym logowaniem kodem OTP.',
        guardianGroup: 'Grupa',
        guardianGroupRequired: 'Wybierz grupę opiekuna.',
        assignmentRequired: 'Twoje konto nie jest przypisane do pielgrzymki.',
        created: 'Konto użytkownika utworzone.',
        roles: { user: 'uczestnik', admin: 'organizator', opiekun: 'opiekun' },
      },
      validation: { email: 'Podaj poprawny adres e-mail.' },
      common: { cancel: 'Anuluj', add: 'Dodaj', error: 'Błąd', saved: 'Zapisano zmiany.' },
    },
  },
})

const pilgrimages = [{ id: 'p1', name: 'Pielgrzymka A' }] as unknown as Pilgrimage[]

const mountDialog = (canGrantAdmin = false) =>
  mount(UserCreateDialog, {
    props: {
      modelValue: true,
      pilgrimages,
      pilgrimageId: 'p1',
      canGrantAdmin,
      assignedPilgrimage: 'p1',
    },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
    attachTo: document.body,
  })

type Wrapper = ReturnType<typeof mountDialog>

const inputs = (wrapper: Wrapper) => wrapper.findAllComponents(QInput)
const selects = (wrapper: Wrapper) => wrapper.findAllComponents(QSelect)
const roleSelect = (wrapper: Wrapper) => selects(wrapper)[0]
const saveButton = (wrapper: Wrapper) => {
  const button = wrapper
    .findAllComponents(QBtn)
    .find((button) => button.attributes('data-testid') === 'admin-user-create-save')
  if (!button) throw new Error('brak przycisku zapisu')
  return button
}

beforeEach(() => {
  mocks.groupsList.mockResolvedValue({ ok: true, data: [] })
})

afterEach(() => {
  document.body.innerHTML = ''
  mocks.create.mockReset()
  mocks.groupsList.mockReset()
})

describe('UserCreateDialog', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const cancel = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Anuluj'),
    )
    if (!cancel) throw new Error('brak przycisku Anuluj')
    cancel.click()
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('zły adres pokazuje błąd na polu i nie woła API', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('nie-email')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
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
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    await inputs(wrapper)[0]?.setValue('n@example.com')
    await inputs(wrapper)[1]?.setValue('Nowa Osoba')
    await roleSelect(wrapper)?.setValue('opiekun')
    await flushPromises()

    const groupSelect = selects(wrapper).find((select) =>
      ((select.props('options') as Array<{ value: string }>) ?? []).some((option) =>
        String(option.value).startsWith('g'),
      ),
    )
    await groupSelect?.setValue('g1')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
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

  it('funkcje: opiekun zawsze, admin tylko dla superadmina', async () => {
    const plain = mountDialog(false)
    await flushPromises()
    const plainOptions = roleSelect(plain)?.props('options') as Array<{ value: string }>
    expect(plainOptions.map((option) => option.value)).toEqual(['opiekun'])
    plain.unmount()

    const superadmin = mountDialog(true)
    await flushPromises()
    const superOptions = roleSelect(superadmin)?.props('options') as Array<{ value: string }>
    expect(superOptions.map((option) => option.value)).toEqual(['opiekun', 'admin'])
    superadmin.unmount()
  })
})
