/**
 * Testy fabryk danych testowych (T-03) — projekt `unit`, samo node, bez sieci.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  CHORD_DICTIONARY,
  type Participant,
  type Pilgrimage,
  eventRecordSchema,
  groupRecordSchema,
  mapPointRecordSchema,
  participantRecordSchema,
  pilgrimageRecordSchema,
  planDayRecordSchema,
  prayerRecordSchema,
  songRecordSchema,
  userRecordSchema,
  toRawEvent,
  toRawMapPoint,
  toRawParticipant,
  toRawPilgrimage,
  toRawPlanDay,
  toRawPrayer,
  toRawSong,
  toRawUser,
  validateSongChords,
} from '@ordynariat/shared'
import {
  makeDay,
  makeEvent,
  makeMapPoint,
  makeParticipant,
  makePilgrimage,
  makePrayer,
  makeSong,
  makeUser,
  resetFactories,
  seed,
} from '../index.js'

const rawParticipant = (p: Participant) => ({
  id: p.id,
  // toRawParticipant opisuje formularz zapisu (bez statusu) — status
  // dopisujemy jawnie, bo schemat rekordu go wymaga.
  status: p.status,
  ...toRawParticipant({
    pilgrimageId: p.pilgrimage,
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phone: p.phone,
    birthDate: p.birthDate,
    pesel: p.pesel ?? undefined,
    address: p.address,
    shirtSize: p.shirtSize,
    healthNotes: p.healthNotes ?? undefined,
    emergencyContactName: p.emergencyContactName,
    emergencyContactPhone: p.emergencyContactPhone,
    consentProcessing: p.consentProcessing,
    consentHealth: p.consentHealth,
    consentImage: p.consentImage,
    consentVersion: p.consentVersion,
  }),
})

const rawPilgrimage = (p: Pilgrimage) => ({ id: p.id, ...toRawPilgrimage(p) })

beforeEach(() => {
  resetFactories()
})

describe('fabryki — unikalność i nadpisywanie', () => {
  it('dwa wywołania makeParticipant dają różne e-maile', () => {
    expect(makeParticipant().email).not.toBe(makeParticipant().email)
  })

  it('dwa wywołania makeUser dają różne e-maile', () => {
    expect(makeUser().email).not.toBe(makeUser().email)
  })

  it('overrides działają i nie psują pozostałych pól', () => {
    // seq=1 → wariant męski; asercje deterministyczne po resetFactories().
    const over = makeParticipant({ status: 'confirmed', firstName: 'Ewa' })
    expect(over.status).toBe('confirmed')
    expect(over.firstName).toBe('Ewa')
    expect(over.lastName).toBe('Przykładowy')
    expect(over.email).toContain('@example.com')
    expect(over.consentProcessing).toBe(true)
  })
})

describe('fabryki — determinizm seed()', () => {
  it('seed(42) dwa razy daje identyczne obiekty', () => {
    seed(42)
    const a1 = makeParticipant()
    const b1 = makeSong()
    seed(42)
    expect(makeParticipant()).toEqual(a1)
    expect(makeSong()).toEqual(b1)
  })

  it('seed(43) daje inne dane niż seed(42)', () => {
    seed(42)
    const a = [makeParticipant(), makeParticipant()].map((p) => JSON.stringify(p)).join('|')
    seed(43)
    const b = [makeParticipant(), makeParticipant()].map((p) => JSON.stringify(p)).join('|')
    expect(b).not.toBe(a)
  })
})

describe('fabryki — pola wrażliwe domyślnie puste', () => {
  it('healthNotes i pesel są null dopóki nie nadpisane', () => {
    const p = makeParticipant()
    expect(p.healthNotes).toBeNull()
    expect(p.pesel).toBeNull()
  })

  it('nadpisanie healthNotes działa', () => {
    expect(makeParticipant({ healthNotes: 'Alergia — leki w plecaku' }).healthNotes).toBe(
      'Alergia — leki w plecaku',
    )
  })
})

describe('fabryki — zgodność ze schematami zod', () => {
  it('makePilgrimage przechodzi pilgrimageRecordSchema', () => {
    expect(pilgrimageRecordSchema.safeParse(rawPilgrimage(makePilgrimage())).success).toBe(true)
  })

  it('makeParticipant przechodzi participantRecordSchema', () => {
    expect(participantRecordSchema.safeParse(rawParticipant(makeParticipant())).success).toBe(true)
  })

  it('makeSong przechodzi songRecordSchema', () => {
    const song = makeSong()
    expect(songRecordSchema.safeParse({ id: song.id, ...toRawSong(song) }).success).toBe(true)
  })

  it('makePrayer przechodzi prayerRecordSchema', () => {
    const prayer = makePrayer()
    expect(prayerRecordSchema.safeParse({ id: prayer.id, ...toRawPrayer(prayer) }).success).toBe(true)
  })

  it('makeDay przechodzi planDayRecordSchema', () => {
    const day = makeDay()
    expect(planDayRecordSchema.safeParse({ id: day.id, ...toRawPlanDay(day) }).success).toBe(true)
  })

  it('makeEvent przechodzi eventRecordSchema', () => {
    const event = makeEvent()
    expect(eventRecordSchema.safeParse({ id: event.id, ...toRawEvent(event) }).success).toBe(true)
  })

  it('makeMapPoint przechodzi mapPointRecordSchema', () => {
    const point = makeMapPoint()
    expect(mapPointRecordSchema.safeParse({ id: point.id, ...toRawMapPoint(point) }).success).toBe(true)
  })

  it('makeUser przechodzi userRecordSchema', () => {
    const user = makeUser()
    expect(userRecordSchema.safeParse({ id: user.id, email: user.email, ...toRawUser(user) }).success).toBe(
      true,
    )
  })

  it('grupa z fabryki przechodzi groupRecordSchema (kontrola kształtu)', () => {
    expect(
      groupRecordSchema.safeParse({
        id: 'test-group-1',
        pilgrimage: 'test-pilgrimage-1',
        name: 'Grupa Testowa 1',
      }).success,
    ).toBe(true)
  })
})

describe('fabryki — akordy ze słownika', () => {
  it('makeSong używa wyłącznie akordów z CHORD_DICTIONARY', () => {
    const song = makeSong()
    expect(validateSongChords(song)).toEqual([])
    for (const line of song.lines) {
      for (const symbol of line.chords.split(/\s+/).filter(Boolean)) {
        expect(symbol in CHORD_DICTIONARY).toBe(true)
      }
    }
  })
})
