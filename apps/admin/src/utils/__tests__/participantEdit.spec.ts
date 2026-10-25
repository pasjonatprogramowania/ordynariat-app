/**
 * Edycja rekordu uczestnika (E3-05): PATCH wyłącznie ze zmienionymi polami,
 * mapowanie błędów serwera na pola formularza i brak PESEL w formularzu.
 */
import { describe, expect, it } from 'vitest'
import type { Participant } from '@ordynariat/shared'
import {
  buildParticipantAdminPatch,
  formFieldFromServer,
  participantEditErrorKind,
  showsPesel,
  toParticipantForm,
} from '../participants'

const participant: Participant = {
  id: 'u1',
  pilgrimage: 'p1',
  group: 'g1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '123456789',
  birthDate: '1990-01-01',
  pesel: '90010112345',
  address: 'ul. Przykładowa 1',
  shirtSize: 'M',
  emergencyContactName: 'Anna',
  emergencyContactPhone: '987654321',
  status: 'pending',
  notes: 'Notatka',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
  consentVersion: '2026-01',
  consentAt: '2026-02-01T10:00:00Z',
  createdAt: '2026-02-01 10:00:00.000Z',
  updatedAt: '2026-02-02 10:00:00.000Z',
}

describe('toParticipantForm', () => {
  it('przenosi tylko pola edytowalne - bez PESEL i e-maila', () => {
    const form = toParticipantForm(participant)

    expect(form).not.toHaveProperty('pesel')
    expect(form).not.toHaveProperty('email')
    expect(form.status).toBe('pending')
    expect(form.groupId).toBe('g1')
  })
})

describe('buildParticipantAdminPatch', () => {
  it('zmiana statusu wysyła wyłącznie status', () => {
    const form = { ...toParticipantForm(participant), status: 'confirmed' as const }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ status: 'confirmed' })
  })

  it('zmiana telefonu wysyła wyłącznie telefon', () => {
    const form = { ...toParticipantForm(participant), phone: ' 500600700 ' }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ phone: '500600700' })
  })

  it('brak zmian daje pusty patch (żadnego PATCH-a)', () => {
    expect(buildParticipantAdminPatch(participant, toParticipantForm(participant))).toEqual({})
  })

  it('wyczyszczenie grupy i notatki wysyła null', () => {
    const form = { ...toParticipantForm(participant), groupId: null, notes: '   ' }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ groupId: null, notes: null })
  })

  it('patch nigdy nie zawiera PESEL ani e-maila', () => {
    const form = { ...toParticipantForm(participant), status: 'cancelled' as const, phone: '111222333' }
    const patch = buildParticipantAdminPatch(participant, form)

    expect(JSON.stringify(patch)).not.toContain('pesel')
    expect(JSON.stringify(patch)).not.toContain('email')
  })
})

describe('błędy zapisu', () => {
  it('mapuje nazwy pól z API na pola formularza', () => {
    expect(formFieldFromServer('phone')).toBe('phone')
    expect(formFieldFromServer('shirt_size')).toBe('shirtSize')
    expect(formFieldFromServer('emergency_contact_phone')).toBe('emergencyContactPhone')
    expect(formFieldFromServer('group')).toBe('groupId')
    expect(formFieldFromServer('nieznane')).toBeNull()
  })

  it('rozpoznaje konflikt, brak uprawnień i błąd walidacji', () => {
    expect(participantEditErrorKind({ kind: 'server', status: 409, message: '', retryable: false })).toBe(
      'conflict',
    )
    expect(participantEditErrorKind({ kind: 'forbidden', status: 403, message: '', retryable: false })).toBe(
      'forbidden',
    )
    expect(participantEditErrorKind({ kind: 'validation', status: 422, message: '', retryable: false })).toBe(
      'validation',
    )
    expect(participantEditErrorKind({ kind: 'server', status: 500, message: '', retryable: true })).toBe(
      'other',
    )
  })
})

describe('PESEL w widoku rekordu', () => {
  it('jest ukryty, gdy pielgrzymka go nie zbiera', () => {
    expect(showsPesel(false, '90010112345')).toBe(false)
  })

  it('jest widoczny tylko gdy pielgrzymka zbiera PESEL i rekord go ma', () => {
    expect(showsPesel(true, '90010112345')).toBe(true)
    expect(showsPesel(true, undefined)).toBe(false)
  })
})
