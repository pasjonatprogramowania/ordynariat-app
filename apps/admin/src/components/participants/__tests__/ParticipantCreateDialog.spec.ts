/**
 * ParticipantCreateDialog (ręczne dodawanie uczestnika): pusty formularz
 * blokuje zapis, poprawny formularz zakłada konto z funkcją (ADR-0044),
 * woła `participants.create` z payloadem jak import CSV i linkuje konto.
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Group } from '@ordynariat/shared'
import ParticipantCreateDialog from '../ParticipantCreateDialog.vue'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  updateAdmin: vi.fn(),
  usersListPage: vi.fn(),
  usersCreate: vi.fn(),
  setGuardianGroup: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => {
  const repos = {
    participants: { create: mocks.create, updateAdmin: mocks.updateAdmin },
    users: {
      listPage: mocks.usersListPage,
      create: mocks.usersCreate,
      setGuardianGroup: mocks.setGuardianGroup,
    },
  }
  return {
    useAdminSessionStore: () => ({ repos }),
    adminRepos: repos,
  }
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      participants: {
        createTitle: 'Nowy uczestnik',
        createHint: 'Uzupełnij dane uczestnika.',
        firstName: 'Imię',
        lastName: 'Nazwisko',
        email: 'E-mail',
        phone: 'Telefon',
        function: 'Funkcja',
        functions: { user: 'uczestnik', opiekun: 'opiekun' },
        groupRequiredForGuardian: 'Opiekun musi mieć grupę.',
        functionMismatch: 'Konto z tym adresem ma inną funkcję.',
        group: 'Grupa',
        noGroup: 'Bez grupy',
        createdOk: 'Uczestnik dodany.',
        invalidField: 'Popraw to pole.',
      },
      validation: {
        firstName: 'Podaj imię.',
        lastName: 'Podaj nazwisko.',
        email: 'Podaj poprawny adres e-mail.',
        phone: 'Podaj poprawny numer telefonu.',
      },
      common: { cancel: 'Anuluj', add: 'Dodaj' },
    },
  },
})

const groups: Group[] = [{ id: 'g1', pilgrimage: 'p1', name: 'Grupa A' }]

const mountDialog = () =>
  mount(ParticipantCreateDialog, {
    props: { modelValue: true, pilgrimageId: 'p1', groups },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
    attachTo: document.body,
  })

const saveButton = (wrapper: ReturnType<typeof mountDialog>) => {
  const button = wrapper
    .findAllComponents(QBtn)
    .find((button) => button.attributes('data-testid') === 'admin-participant-create-save')
  if (!button) throw new Error('brak przycisku zapisu')
  return button
}

afterEach(() => {
  document.body.innerHTML = ''
  mocks.create.mockReset()
  mocks.updateAdmin.mockReset()
  mocks.usersListPage.mockReset()
  mocks.usersCreate.mockReset()
  mocks.setGuardianGroup.mockReset()
})

describe('ParticipantCreateDialog - ręczne dodawanie', () => {
  it('pusty formularz blokuje zapis i pokazuje błędy na polach', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.create).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Podaj imię.')
    expect(document.body.textContent).toContain('Podaj nazwisko.')
    expect(document.body.textContent).toContain('Podaj poprawny adres e-mail.')
    expect(document.body.textContent).toContain('Podaj poprawny numer telefonu.')

    wrapper.unmount()
  })

  it('puste pola mają ustawione :error i :error-message', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    const qInputs = wrapper.findAllComponents(QInput)
    expect(qInputs[0]!.props('error')).toBe(true)
    expect(qInputs[2]!.props('error')).toBe(true)
    expect(document.body.textContent).toContain('Podaj imię.')
    expect(document.body.textContent).toContain('Podaj poprawny adres e-mail.')

    wrapper.unmount()
  })

  it('zły e-mail blokuje zapis', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    await inputs[0]?.setValue('Jan')
    await inputs[1]?.setValue('Kowalski')
    await inputs[2]?.setValue('nie-adres')
    await inputs[3]?.setValue('+48 000 000 000')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.create).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('poprawny formularz zakłada konto, tworzy uczestnika i linkuje', async () => {
    const created = { id: 's1', updatedAt: '2026-11-08T00:00:00.000Z' }
    mocks.usersListPage.mockResolvedValue({ ok: true, data: { items: [] } })
    mocks.usersCreate.mockResolvedValue({ ok: true, data: { id: 'u1', role: 'user' } })
    mocks.create.mockResolvedValue({ ok: true as const, data: created })
    mocks.updateAdmin.mockResolvedValue({ ok: true as const, data: created })
    const wrapper = mountDialog()
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    await inputs[0]?.setValue('Jan')
    await inputs[1]?.setValue('Kowalski')
    await inputs[2]?.setValue('jan.kowalski@example.com')
    await inputs[3]?.setValue('+48 000 000 000')
    const group = wrapper.findAllComponents(QSelect)[1]
    if (!group) throw new Error('brak selecta grupy w formularzu')
    group.vm.$emit('update:modelValue', 'g1')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.usersCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'jan.kowalski@example.com',
        role: 'user',
        assignedPilgrimage: 'p1',
      }),
    )
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimageId: 'p1',
        firstName: 'Jan',
        lastName: 'Kowalski',
        email: 'jan.kowalski@example.com',
        phone: '+48 000 000 000',
        consentProcessing: true,
      }),
    )
    expect(mocks.updateAdmin).toHaveBeenCalledWith('s1', { userId: 'u1' }, created.updatedAt)
    expect(mocks.updateAdmin).toHaveBeenCalledWith('s1', { groupId: 'g1' }, created.updatedAt)
    expect(wrapper.emitted('created')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])

    wrapper.unmount()
  })

  it('opiekun bez grupy nie woła API i pokazuje błąd na polu grupy', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    await inputs[0]?.setValue('Jan')
    await inputs[1]?.setValue('Kowalski')
    await inputs[2]?.setValue('jan.kowalski@example.com')
    await inputs[3]?.setValue('+48 000 000 000')
    const role = wrapper.findAllComponents(QSelect)[0]
    role?.vm.$emit('update:modelValue', 'opiekun')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(mocks.usersCreate).not.toHaveBeenCalled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Opiekun musi mieć grupę.')

    wrapper.unmount()
  })

  const fillAndSave = async (wrapper: ReturnType<typeof mountDialog>, email: string) => {
    const inputs = wrapper.findAllComponents(QInput)
    await inputs[0]?.setValue('Jan')
    await inputs[1]?.setValue('Kowalski')
    await inputs[2]?.setValue(email)
    await inputs[3]?.setValue('+48 000 000 000')
    await flushPromises()
    await saveButton(wrapper).trigger('click')
    await flushPromises()
  }

  const mockSaved = (accounts: Array<{ id: string; email: string; role: string }>) => {
    const created = { id: 's1', updatedAt: '2026-11-08T00:00:00.000Z' }
    mocks.usersListPage.mockResolvedValue({ ok: true, data: { items: accounts } })
    mocks.usersCreate.mockResolvedValue({ ok: true, data: { id: 'u1', role: 'user' } })
    mocks.create.mockResolvedValue({ ok: true as const, data: created })
    mocks.updateAdmin.mockResolvedValue({ ok: true as const, data: created })
  }

  it('wielkie litery w e-mailu trafiają do serwera jako małe (#965)', async () => {
    mockSaved([])
    const wrapper = mountDialog()
    await flushPromises()

    await fillAndSave(wrapper, 'Jan.Kowalski@Example.com')

    const email = 'jan.kowalski@example.com'
    expect(mocks.usersCreate).toHaveBeenCalledWith(expect.objectContaining({ email }))
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ email }))

    wrapper.unmount()
  })

  it('istniejące konto jest znajdowane mimo innej wielkości liter (#965)', async () => {
    mockSaved([{ id: 'u9', email: 'Jan.Kowalski@Example.com', role: 'user' }])
    const wrapper = mountDialog()
    await flushPromises()

    await fillAndSave(wrapper, 'JAN.KOWALSKI@example.com')

    expect(mocks.usersListPage).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'email:lower = "jan.kowalski@example.com"' }),
    )
    expect(mocks.usersCreate).not.toHaveBeenCalled()
    expect(mocks.updateAdmin).toHaveBeenCalledWith('s1', { userId: 'u9' }, expect.any(String))

    wrapper.unmount()
  })

  it('przy dwóch kontach wybiera to z małymi literami, bo na nie działa logowanie (#965)', async () => {
    mockSaved([
      { id: 'u9', email: 'Jan.Kowalski@Example.com', role: 'user' },
      { id: 'u2', email: 'jan.kowalski@example.com', role: 'user' },
    ])
    const wrapper = mountDialog()
    await flushPromises()

    await fillAndSave(wrapper, 'jan.kowalski@example.com')

    expect(mocks.updateAdmin).toHaveBeenCalledWith('s1', { userId: 'u2' }, expect.any(String))

    wrapper.unmount()
  })
})
