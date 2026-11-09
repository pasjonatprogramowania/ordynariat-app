/**
 * A-15: konflikt 409 nie zamyka formularza i pozwala odświeżyć rekord.
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Participant } from '@ordynariat/shared'
import ParticipantEditDialog from '../ParticipantEditDialog.vue'

const mocks = vi.hoisted(() => ({ updateAdmin: vi.fn() }))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => {
  const repos = { participants: { updateAdmin: mocks.updateAdmin } }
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
        editTitle: 'Edycja uczestnika',
        status: 'Status',
        group: 'Grupa',
        phone: 'Telefon',
        shirtSize: 'Rozmiar koszulki',
        emergencyContactName: 'Imię i nazwisko kontaktu',
        emergencyContactPhone: 'Telefon kontaktu',
        notes: 'Notatka organizatora',
        conflict: 'Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.',
        refreshData: 'Odśwież dane',
        noChanges: 'Brak zmian do zapisania.',
      },
      validation: {
        record: 'Popraw to pole.',
        phone: 'Podaj poprawny numer telefonu.',
      },
      common: { cancel: 'Anuluj', save: 'Zapisz' },
    },
  },
})

const participant: Participant = {
  id: 'u1',
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Testowy',
  email: 'jan@example.com',
  phone: '600100200',
  birthDate: '1990-05-12',
  militaryUnit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  status: 'confirmed',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
  updatedAt: '2026-11-06 10:00:00.000Z',
}

/** Kolejność pól tekstowych: imię, nazwisko, e-mail, telefon, data, jednostka, stopień, stanowisko. */
const phoneInput = (wrapper: ReturnType<typeof mountDialog>) => {
  const phone = wrapper.findAllComponents(QInput)[3]
  if (!phone) throw new Error('brak pola telefonu w formularzu')
  return phone
}

const mountDialog = () =>
  mount(ParticipantEditDialog, {
    props: { modelValue: true, participant, groups: [] },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
    attachTo: document.body,
  })

afterEach(() => {
  document.body.innerHTML = ''
  mocks.updateAdmin.mockReset()
})

describe('ParticipantEditDialog — konflikt edycji', () => {
  it('przy 409 nie zamyka formularza, pokazuje komunikat i pozwala odświeżyć', async () => {
    mocks.updateAdmin.mockResolvedValue({
      ok: false,
      error: {
        kind: 'server',
        status: 409,
        message: 'Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.',
        retryable: false,
      },
    })
    const wrapper = mountDialog()
    await flushPromises()

    phoneInput(wrapper).vm.$emit('update:modelValue', '600999999')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-edit')
    expect(saveButton).toBeDefined()
    await saveButton?.trigger('click')
    await flushPromises()

    expect(mocks.updateAdmin).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ phone: '600999999' }),
      participant.updatedAt,
    )
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(document.body.textContent).toContain('Rekord zmienił się na innym urządzeniu')

    const refreshButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-refresh')
    expect(refreshButton).toBeDefined()
    await refreshButton?.trigger('click')
    await flushPromises()
    expect(wrapper.emitted('refresh')).toHaveLength(1)

    wrapper.unmount()
  })

  it('zły telefon pokazuje zdanie walidacji, nie klucz (bez podwójnego prefixu)', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    phoneInput(wrapper).vm.$emit('update:modelValue', '1')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-edit')
    expect(saveButton).toBeDefined()
    await saveButton?.trigger('click')
    await flushPromises()

    expect(mocks.updateAdmin).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Podaj poprawny numer telefonu.')
    expect(document.body.textContent).not.toContain('validation.')

    wrapper.unmount()
  })

  it('zmiana nazwiska i stopnia wysyła wyłącznie te pola', async () => {
    mocks.updateAdmin.mockResolvedValue({
      ok: true as const,
      data: { ...participant, lastName: 'Nowak', rank: 'plutonowy' },
    })
    const wrapper = mountDialog()
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    inputs[1]?.vm.$emit('update:modelValue', 'Nowak')
    inputs[6]?.vm.$emit('update:modelValue', 'plutonowy')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-edit')
    await saveButton?.trigger('click')
    await flushPromises()

    expect(mocks.updateAdmin).toHaveBeenCalledWith(
      'u1',
      { lastName: 'Nowak', rank: 'plutonowy' },
      participant.updatedAt,
    )
    wrapper.unmount()
  })
})
