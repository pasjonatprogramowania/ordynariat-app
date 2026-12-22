import { describe, expect, it } from 'vitest'
import { CONSENT_TEXTS } from './consent/consentTexts.js'
import {
  eventFormSchema,
  feedbackFormSchema,
  groupFormSchema,
  mapPointFormSchema,
  mapRouteFormSchema,
  newsFormSchema,
  otpCodeSchema,
  otpRequestSchema,
  otpVerifySchema,
  participantAdminEditSchema,
  participantEditSchema,
  personFormSchema,
  pilgrimageFormSchema,
  planDayFormSchema,
  prayerFormSchema,
  signupSchema,
  songFormSchema,
  userSchema,
} from './validation.js'

const validSignup = {
  pilgrimageId: 'p-1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '123456789',
  militaryUnit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consentProcessing: true as const,
  consentImage: true as const,
}

describe('signupSchema', () => {
  it('przyjmuje poprawny zapis', () => {
    expect(signupSchema.safeParse(validSignup).success).toBe(true)
  })

  it('odrzuca zapis bez zgody na przetwarzanie danych', () => {
    const result = signupSchema.safeParse({ ...validSignup, consentProcessing: false })
    expect(result.success).toBe(false)
  })

  it('odrzuca zapis bez zgody na wizerunek', () => {
    const result = signupSchema.safeParse({ ...validSignup, consentImage: false })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message === 'validation.consentImage')).toBe(true)
    }
  })

  it('zgoda na wizerunek wymagana w CONSENT_TEXTS jest wymuszana przez signupSchema', () => {
    expect(CONSENT_TEXTS.image.required).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, consentImage: false }).success).toBe(false)
  })

  it('odrzuca zapis bez pól wojskowych', () => {
    for (const field of ['militaryUnit', 'rank', 'position'] as const) {
      const bezPola: Record<string, unknown> = { ...validSignup }
      delete bezPola[field]
      const result = signupSchema.safeParse(bezPola)
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path.includes(field))).toBe(true)
      }
    }
  })

  it('odrzuca za długie pola wojskowe', () => {
    expect(signupSchema.safeParse({ ...validSignup, militaryUnit: 'a'.repeat(121) }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, rank: 'a'.repeat(81) }).success).toBe(false)
    expect(signupSchema.safeParse({ ...validSignup, position: 'a'.repeat(121) }).success).toBe(false)
  })

  it('wycina usunięte pola formularza (shirtSize, healthNotes, kontakty alarmowe)', () => {
    const result = signupSchema.safeParse({
      ...validSignup,
      shirtSize: 'M',
      healthNotes: 'alergia na penicylinę',
      consentHealth: true,
      emergencyContactName: 'Anna',
      emergencyContactPhone: '987654321',
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data).not.toHaveProperty('shirtSize')
    expect(result.data).not.toHaveProperty('healthNotes')
    expect(result.data).not.toHaveProperty('consentHealth')
    expect(result.data).not.toHaveProperty('emergencyContactName')
    expect(result.data).not.toHaveProperty('emergencyContactPhone')
  })

  it('odrzuca błędny adres e-mail', () => {
    expect(signupSchema.safeParse({ ...validSignup, email: 'nie-adres' }).success).toBe(false)
  })

  it('odrzuca zapis bez pielgrzymki', () => {
    const bezPielgrzymki: Record<string, unknown> = { ...validSignup }
    delete bezPielgrzymki.pilgrimageId
    expect(signupSchema.safeParse(bezPielgrzymki).success).toBe(false)
  })
})

describe('schematy OTP', () => {
  it('akceptuje sześć cyfr', () => {
    expect(otpCodeSchema.safeParse('123456').success).toBe(true)
  })

  it('odrzuca kod innej długości', () => {
    expect(otpCodeSchema.safeParse('12345').success).toBe(false)
  })

  it('odrzuca żądanie kodu bez adresu e-mail', () => {
    expect(otpRequestSchema.safeParse({ email: 'nie-adres' }).success).toBe(false)
    expect(otpRequestSchema.safeParse({ email: 'jan@example.com' }).success).toBe(true)
  })

  it('odrzuca weryfikację bez identyfikatora kodu', () => {
    expect(otpVerifySchema.safeParse({ otpId: '', password: '123456' }).success).toBe(false)
    expect(otpVerifySchema.safeParse({ otpId: 'otp-1', password: '123456' }).success).toBe(true)
  })
})

describe('participantEditSchema', () => {
  it('przyjmuje zmianę telefonu', () => {
    expect(participantEditSchema.safeParse({ phone: '123456789' }).success).toBe(true)
  })

  it('dopuszcza wyczyszczenie rozmiaru koszulki', () => {
    const result = participantEditSchema.safeParse({ shirtSize: null })
    expect(result.success).toBe(true)
  })

  it('odrzuca za krótki telefon', () => {
    expect(participantEditSchema.safeParse({ phone: '123' }).success).toBe(false)
  })
})

describe('participantAdminEditSchema', () => {
  it('przyjmuje status, grupę i notatkę', () => {
    const result = participantAdminEditSchema.safeParse({
      status: 'confirmed',
      groupId: 'g-1',
      notes: 'Zgłoszenie telefoniczne',
    })
    expect(result.success).toBe(true)
  })

  it('dopuszcza wyczyszczenie grupy', () => {
    expect(participantAdminEditSchema.safeParse({ status: 'pending', groupId: null }).success).toBe(true)
  })

  it('odrzuca nieznany status', () => {
    expect(participantAdminEditSchema.safeParse({ status: 'inny' }).success).toBe(false)
  })

  it('usuwa PESEL z danych formularza (formularz go nie edytuje)', () => {
    const result = participantAdminEditSchema.safeParse({ status: 'pending', pesel: '90010112345' })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data).not.toHaveProperty('pesel')
  })

  it('przyjmuje pola z formularza zapisu (imię, nazwisko, e-mail, telefon, data urodzenia, wojsko)', () => {
    const result = participantAdminEditSchema.safeParse({
      status: 'confirmed',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '600100200',
      birthDate: '1990-05-12',
      militaryUnit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
    })
    expect(result.success).toBe(true)
  })

  it('odrzuca zły e-mail i złą datę urodzenia w edycji organizatora', () => {
    expect(participantAdminEditSchema.safeParse({ status: 'pending', email: 'nie-mail' }).success).toBe(false)
    expect(participantAdminEditSchema.safeParse({ status: 'pending', birthDate: '12-05-1990' }).success).toBe(
      false,
    )
  })
})

describe('userSchema (sesja)', () => {
  it('przyjmuje rekord użytkownika z modelu domenowego', () => {
    const result = userSchema.safeParse({
      id: 'usr1',
      email: 'jan@example.com',
      role: 'admin',
      consentMarketing: false,
    })
    expect(result.success).toBe(true)
  })

  it('odrzuca rekord bez zgody marketingowej', () => {
    const result = userSchema.safeParse({ id: 'usr1', email: 'jan@example.com', role: 'user' })
    expect(result.success).toBe(false)
  })

  it('przyjmuje rolę opiekuna grupy (ADR-0042)', () => {
    const result = userSchema.safeParse({
      id: 'usr9',
      email: 'opiekun@example.com',
      role: 'opiekun',
      consentMarketing: false,
    })
    expect(result.success).toBe(true)
  })
})

describe('formularze organizatora', () => {
  const pilgrimage = {
    name: 'Pielgrzymka Wojskowa 2026',
    slug: 'pielgrzymka-2026',
    edition: 2026,
    startDate: '2026-08-15',
    endDate: '2026-08-20',
    status: 'published',
    enrollmentOpen: true,
    collectPesel: false,
    retentionMonths: 12,
  }

  it('przyjmuje komplet danych pielgrzymki', () => {
    expect(pilgrimageFormSchema.safeParse(pilgrimage).success).toBe(true)
  })

  it('uzupełnia brakujące collectPesel/retentionMonths defaultami (false/0)', () => {
    const bezPolityki: Record<string, unknown> = { ...pilgrimage }
    delete bezPolityki.collectPesel
    delete bezPolityki.retentionMonths
    const result = pilgrimageFormSchema.safeParse(bezPolityki)
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.collectPesel).toBe(false)
    expect(result.data.retentionMonths).toBe(0)
  })

  it('chatDisabled: brak pola = czat włączony, jawne true przechodzi', () => {
    const bezCzatu: Record<string, unknown> = { ...pilgrimage }
    delete bezCzatu.chatDisabled
    const domyslny = pilgrimageFormSchema.safeParse(bezCzatu)
    expect(domyslny.success).toBe(true)
    if (domyslny.success) expect(domyslny.data.chatDisabled).toBe(false)

    const wylaczony = pilgrimageFormSchema.safeParse({ ...pilgrimage, chatDisabled: true })
    expect(wylaczony.success).toBe(true)
    if (wylaczony.success) expect(wylaczony.data.chatDisabled).toBe(true)
  })

  it('przepuszcza jawne wartości collectPesel/retentionMonths', () => {
    const result = pilgrimageFormSchema.safeParse({
      ...pilgrimage,
      collectPesel: true,
      retentionMonths: 24,
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.collectPesel).toBe(true)
    expect(result.data.retentionMonths).toBe(24)
  })

  it('odrzuca pielgrzymkę bez adresu slug', () => {
    const bezSlug: Record<string, unknown> = { ...pilgrimage }
    delete bezSlug.slug
    expect(pilgrimageFormSchema.safeParse(bezSlug).success).toBe(false)
  })

  it('odrzuca grupę bez pielgrzymki', () => {
    expect(groupFormSchema.safeParse({ name: 'Grupa 1' }).success).toBe(false)
    expect(groupFormSchema.safeParse({ pilgrimage: 'p-1', name: 'Grupa 1' }).success).toBe(true)
  })

  it('przyjmuje grupę z opiekunem-linkiem do uczestnika', () => {
    expect(
      groupFormSchema.safeParse({ pilgrimage: 'p-1', name: 'Grupa 1', leaderParticipantId: 'u-1' }).success,
    ).toBe(true)
    expect(
      groupFormSchema.safeParse({ pilgrimage: 'p-1', name: 'Grupa 1', leaderParticipantId: '' }).success,
    ).toBe(false)
  })

  it('przyjmuje pieśń z liniami', () => {
    const song = {
      pilgrimage: 'p-1',
      slug: 'barka',
      title: 'Barka',
      lines: [{ text: 'Witaj', chords: 'C' }],
    }
    expect(songFormSchema.safeParse(song).success).toBe(true)
    expect(songFormSchema.safeParse({ ...song, lines: [] }).success).toBe(false)
  })

  it('odrzuca modlitwę bez treści', () => {
    const prayer = { pilgrimage: 'p-1', slug: 'ojcze', title: 'Ojcze' }
    expect(prayerFormSchema.safeParse(prayer).success).toBe(false)
    expect(prayerFormSchema.safeParse({ ...prayer, body: 'Tekst' }).success).toBe(true)
  })

  it('odrzuca dzień planu bez numeru dnia', () => {
    const day = { pilgrimage: 'p-1', date: '2026-08-15' }
    expect(planDayFormSchema.safeParse(day).success).toBe(false)
    expect(planDayFormSchema.safeParse({ ...day, dayNumber: 1 }).success).toBe(true)
  })

  it('odrzuca wydarzenie bez godziny rozpoczęcia', () => {
    const event = {
      pilgrimage: 'p-1',
      day: 'd-1',
      slug: 'msza-poranna',
      title: 'Msza poranna',
      type: 'mass',
    }
    expect(eventFormSchema.safeParse(event).success).toBe(false)
    expect(eventFormSchema.safeParse({ ...event, startsAt: '2026-08-15T06:00:00Z' }).success).toBe(true)
  })

  it('odrzuca nieznany typ wydarzenia', () => {
    const event = {
      pilgrimage: 'p-1',
      day: 'd-1',
      slug: 'msza-poranna',
      title: 'Msza poranna',
      type: 'pobudka',
      startsAt: '2026-08-15T06:00:00Z',
    }
    expect(eventFormSchema.safeParse(event).success).toBe(false)
  })

  it('odrzuca punkt mapy bez współrzędnych', () => {
    const point = { pilgrimage: 'p-1', name: 'Kaplica' }
    expect(mapPointFormSchema.safeParse(point).success).toBe(false)
    expect(mapPointFormSchema.safeParse({ ...point, lat: 52.1, lng: 21.2 }).success).toBe(true)
  })

  it('przyjmuje trasę o różnych końcach, odrzuca trasę zapętloną', () => {
    const route = { pilgrimage: 'p-1', name: 'Szlak', from: 'mp1', to: 'mp2' }
    expect(mapRouteFormSchema.safeParse(route).success).toBe(true)
    expect(mapRouteFormSchema.safeParse({ ...route, to: 'mp1' }).success).toBe(false)
    expect(mapRouteFormSchema.safeParse({ pilgrimage: 'p-1', name: 'Szlak' }).success).toBe(false)
  })
})

describe('ogłoszenia i osoby/kontakty', () => {
  it('przyjmuje ogłoszenie i osobę z opcjonalnymi polami', () => {
    const news = {
      pilgrimage: 'p-1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      excerpt: 'Krótko',
      imageUrl: 'https://example.org/plakat.jpg',
      isPublished: true,
    }
    const person = {
      pilgrimage: 'p-1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
    }

    expect(newsFormSchema.safeParse(news).success).toBe(true)
    expect(personFormSchema.safeParse(person).success).toBe(true)
    expect(personFormSchema.safeParse({ ...person, email: '' }).success).toBe(true)
  })

  it('odrzuca ogłoszenie bez treści i osobę bez imienia', () => {
    expect(newsFormSchema.safeParse({ pilgrimage: 'p-1', title: 'Zbiórka' }).success).toBe(false)
    expect(personFormSchema.safeParse({ pilgrimage: 'p-1' }).success).toBe(false)
  })

  it('odrzuca adres ogłoszenia, który nie jest http(s)', () => {
    const news = {
      pilgrimage: 'p-1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      linkUrl: 'javascript:alert(1)',
    }

    expect(newsFormSchema.safeParse(news).success).toBe(false)
  })
})

describe('pesel w signupSchema', () => {
  it('przyjmuje poprawny PESEL z dobrą sumą kontrolną', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: '44051401359' }).success).toBe(true)
  })

  it('odrzuca PESEL ze złą sumą kontrolną', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: '44051401360' }).success).toBe(false)
  })

  it('odrzuca PESEL z literami', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: 'abcdefghijk' }).success).toBe(false)
  })

  it('odrzuca za krótki PESEL', () => {
    expect(signupSchema.safeParse({ ...validSignup, pesel: '12345' }).success).toBe(false)
  })

  it('dopuszcza brak PESEL i pusty string (formularz wysyła pusty input)', () => {
    expect(signupSchema.safeParse(validSignup).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, pesel: '' }).success).toBe(true)
  })
})

describe('birthDate w signupSchema', () => {
  it('przyjmuje datę ISO i pusty string', () => {
    expect(signupSchema.safeParse({ ...validSignup, birthDate: '1990-05-01' }).success).toBe(true)
    expect(signupSchema.safeParse({ ...validSignup, birthDate: '' }).success).toBe(true)
    expect(signupSchema.safeParse(validSignup).success).toBe(true)
  })

  it('odrzuca datę w innym formacie', () => {
    expect(signupSchema.safeParse({ ...validSignup, birthDate: '01.05.1990' }).success).toBe(false)
  })
})

describe('kontakt pielgrzymki w pilgrimageFormSchema', () => {
  const pilgrimage = {
    name: 'Pielgrzymka Wojskowa 2026',
    slug: 'pielgrzymka-2026',
    edition: 2026,
    startDate: '2026-08-15',
    endDate: '2026-08-20',
    status: 'published',
    enrollmentOpen: true,
    collectPesel: false,
    retentionMonths: 12,
  }

  it('przyjmuje poprawny e-mail i adres https albo ich brak', () => {
    const result = pilgrimageFormSchema.safeParse({
      ...pilgrimage,
      contactEmail: 'kontakt@example.com',
      privacyPolicyUrl: 'https://example.com/prywatnosc',
    })
    expect(result.success).toBe(true)
    expect(pilgrimageFormSchema.safeParse(pilgrimage).success).toBe(true)
  })

  it('odrzuca błędny e-mail kontaktowy', () => {
    expect(pilgrimageFormSchema.safeParse({ ...pilgrimage, contactEmail: 'nie-adres' }).success).toBe(false)
  })

  it('odrzuca politykę prywatności, która nie jest http(s)', () => {
    expect(
      pilgrimageFormSchema.safeParse({ ...pilgrimage, privacyPolicyUrl: 'javascript:alert(1)' }).success,
    ).toBe(false)
  })
})

describe('współrzędne w mapPointFormSchema', () => {
  const point = { pilgrimage: 'p-1', name: 'Kaplica', lat: 52.1, lng: 21.2 }

  it('przyjmuje poprawne współrzędne i wolny tekst kategorii (ADR-0037)', () => {
    expect(mapPointFormSchema.safeParse({ ...point, category: 'kaplica' }).success).toBe(true)
  })

  it('odrzuca szerokość poza zakresem -90..90', () => {
    expect(mapPointFormSchema.safeParse({ ...point, lat: 91 }).success).toBe(false)
    expect(mapPointFormSchema.safeParse({ ...point, lat: -91 }).success).toBe(false)
  })

  it('odrzuca długość poza zakresem -180..180', () => {
    expect(mapPointFormSchema.safeParse({ ...point, lng: 181 }).success).toBe(false)
    expect(mapPointFormSchema.safeParse({ ...point, lng: -181 }).success).toBe(false)
  })
})

describe('feedbackFormSchema', () => {
  const feedback = {
    source: 'anonymous_survey',
    category: 'suggestion',
    message: 'Proszę o więcej ławek przy kaplicy.',
  }

  it('przyjmuje poprawną opinię', () => {
    expect(feedbackFormSchema.safeParse(feedback).success).toBe(true)
  })

  it('odrzuca zbyt krótką treść', () => {
    expect(feedbackFormSchema.safeParse({ ...feedback, message: 'ab' }).success).toBe(false)
  })

  it('odrzuca nieznaną kategorię', () => {
    expect(feedbackFormSchema.safeParse({ ...feedback, category: 'spam' }).success).toBe(false)
  })

  it('wymaga nazwy uczelni, gdy university to other', () => {
    expect(feedbackFormSchema.safeParse({ ...feedback, university: 'other' }).success).toBe(false)
    expect(
      feedbackFormSchema.safeParse({ ...feedback, university: 'other', universityOther: '  ' }).success,
    ).toBe(false)
    expect(
      feedbackFormSchema.safeParse({
        ...feedback,
        university: 'other',
        universityOther: 'Politechnika Przykładowa',
      }).success,
    ).toBe(true)
  })

  it('nie wymaga nazwy uczelni dla innych wartości university', () => {
    expect(feedbackFormSchema.safeParse({ ...feedback, university: 'wat' }).success).toBe(true)
  })
})
