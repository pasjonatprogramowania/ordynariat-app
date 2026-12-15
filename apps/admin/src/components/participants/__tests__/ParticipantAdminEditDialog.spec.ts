/**
 * ParticipantAdminEditDialog (audyt walidacji): zły telefon blokuje zapis
 * i pokazuje błąd przy polu (zod `participantAdminEditSchema`).
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Participant } from '@ordynariat/shared'
import ParticipantAdminEditDialog from '../ParticipantAdminEditDialog.vue'

const mocks = vi.hoisted(() => ({ updateAdmin: vi.fn() }))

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
        statusLabel: {
          pending: 'Oczekujący',
          confirmed: 'Potwierdzony',
          waitlist: 'Rezerwa',
          cancelled: 'Anulowany',
        },
        group: 'Grupa',
        noGroup: 'Bez grupy',
        phone: 'Telefon',
        shirtSize: 'Rozmiar koszulki',
        emergencyContact: 'Kontakt',
        notes: 'Notatka organizatora',
        healthNotes: 'Zdrowie',
      },
      validation: {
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
  status: 'confirmed',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
  updatedAt: '2026-11-06 10:00:00.000Z',
}

const mountDialog = () =>
  mount(ParticipantAdminEditDialog, {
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

describe('ParticipantAdminEditDialog — walidacja zod', () => {
  it('zły telefon blokuje zapis i pokazuje błąd przy polu', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const phone = wrapper.findAllComponents(QInput)[0]
    if (!phone) throw new Error('brak pola telefonu w formularzu')
    phone.vm.$emit('update:modelValue', '1')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-edit')
    if (!saveButton) throw new Error('brak przycisku zapisu')
    await saveButton.trigger('click')
    await flushPromises()

    expect(mocks.updateAdmin).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Podaj poprawny numer telefonu.')

    wrapper.unmount()
  })

  it('poprawny telefon przechodzi walidację i woła updateAdmin', async () => {
    const updated = { ...participant, phone: '600999999' }
    mocks.updateAdmin.mockResolvedValue({ ok: true as const, data: updated })
    const wrapper = mountDialog()
    await flushPromises()

    const phone = wrapper.findAllComponents(QInput)[0]
    if (!phone) throw new Error('brak pola telefonu w formularzu')
    phone.vm.$emit('update:modelValue', '600999999')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-participant-edit')
    if (!saveButton) throw new Error('brak przycisku zapisu')
    await saveButton.trigger('click')
    await flushPromises()

    expect(mocks.updateAdmin).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})
