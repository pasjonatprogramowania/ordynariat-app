/**
 * Fabryka uczestników (T-03) — model domenowy z `@ordynariat/shared`.
 *
 * Minimalizacja (ADR-0010 pkt 2): `healthNotes` i `pesel` są domyślnie `null`
 * (tak puste pola zwraca PocketBase); telefon z zakresu 500–599.
 */
import type { Participant } from '@ordynariat/shared'
import { createFactory, random } from './index.js'

/** Puste pole wrażliwe to `null`, nie `undefined` — jak w odpowiedziach PocketBase. */
const emptySensitive = null as unknown as undefined

const phone = (): string => `+485${String(Math.floor(random() * 10000000)).padStart(7, '0')}`

export const makeParticipant = createFactory<Participant>((seq) => {
  const female = seq % 2 === 0
  const first = female ? 'anna' : 'jan'
  const last = female ? 'przykladowa' : 'przykladowy'
  return {
    id: `test-participant-${seq}`,
    pilgrimage: 'test-pilgrimage-1',
    firstName: female ? 'Anna' : 'Jan',
    lastName: female ? 'Przykładowa' : 'Przykładowy',
    email: `${first}.${last}${seq}@example.com`,
    phone: phone(),
    status: 'pending',
    healthNotes: emptySensitive,
    pesel: emptySensitive,
    consentProcessing: true,
    consentHealth: false,
    consentImage: false,
    consentVersion: 'v1',
  }
})
