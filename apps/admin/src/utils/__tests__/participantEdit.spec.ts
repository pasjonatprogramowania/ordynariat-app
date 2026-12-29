/**
 * Edycja rekordu uczestnika (E3-05): pola z formularza zapisu plus decyzje
 * organizatora (status, grupa). PATCH wyłącznie ze zmienionymi polami,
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
  militaryUnit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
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
  it('przenosi pola z formularza zapisu - bez PESEL i bez pól organizatora sprzed zmiany', () => {
    const form = toParticipantForm(participant)

    expect(form).not.toHaveProperty('pesel')
    expect(form).not.toHaveProperty('shirtSize')
    expect(form).not.toHaveProperty('healthNotes')
    expect(form).not.toHaveProperty('emergencyContactName')
    expect(form).not.toHaveProperty('emergencyContactPhone')
    expect(form).not.toHaveProperty('notes')
    expect(form.status).toBe('pending')
    expect(form.groupId).toBe('g1')
    expect(form.firstName).toBe('Jan')
    expect(form.lastName).toBe('Kowalski')
    expect(form.email).toBe('jan@example.com')
    expect(form.birthDate).toBe('1990-01-01')
    expect(form.militaryUnit).toBe('1 Brygada Pancerna')
    expect(form.rank).toBe('kapral')
    expect(form.position).toBe('dowódca drużyny')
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

  it('zmiana nazwiska i e-maila wysyła wyłącznie te pola', () => {
    const form = {
      ...toParticipantForm(participant),
      lastName: 'Nowak',
      email: 'jan.nowak@example.com',
    }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({
      lastName: 'Nowak',
      email: 'jan.nowak@example.com',
    })
  })

  it('wyczyszczenie daty urodzenia wysyła null', () => {
    const form = { ...toParticipantForm(participant), birthDate: '   ' }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ birthDate: null })
  })

  it('nowy e-mail idzie małymi literami (#965)', () => {
    const form = { ...toParticipantForm(participant), email: ' Jan.Nowak@Example.com ' }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ email: 'jan.nowak@example.com' })
  })

  it('zastany adres z wielką literą nie jest przepisywany przy zapisie (#965)', () => {
    const legacy = { ...participant, email: 'Jan.Kowalski@Example.com' }
    expect(buildParticipantAdminPatch(legacy, toParticipantForm(legacy))).toEqual({})
  })

  it('brak zmian daje pusty patch (żadnego PATCH-a)', () => {
    expect(buildParticipantAdminPatch(participant, toParticipantForm(participant))).toEqual({})
  })

  it('wyczyszczenie grupy wysyła null', () => {
    const form = { ...toParticipantForm(participant), groupId: null }
    expect(buildParticipantAdminPatch(participant, form)).toEqual({ groupId: null })
  })

  it('patch nigdy nie zawiera PESEL', () => {
    const form = { ...toParticipantForm(participant), status: 'cancelled' as const, phone: '111222333' }
    const patch = buildParticipantAdminPatch(participant, form)

    expect(JSON.stringify(patch)).not.toContain('pesel')
  })
})

describe('błędy zapisu', () => {
  it('mapuje nazwy pól z API na pola formularza', () => {
    expect(formFieldFromServer('phone')).toBe('phone')
    expect(formFieldFromServer('first_name')).toBe('firstName')
    expect(formFieldFromServer('email')).toBe('email')
    expect(formFieldFromServer('military_unit')).toBe('militaryUnit')
    expect(formFieldFromServer('group')).toBe('groupId')
    expect(formFieldFromServer('shirt_size')).toBeNull()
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
