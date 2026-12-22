import { describe, expect, it } from 'vitest'
import {
  toAccessLog,
  toEmailMessage,
  toEvent,
  toFavorite,
  toGroup,
  toMapPoint,
  toMapRoute,
  toNews,
  toParticipant,
  toPerson,
  toPilgrimage,
  toPilgrimageDocument,
  toPlanDay,
  toPrayer,
  toPublicPilgrimage,
  toPushSubscription,
  toRecording,
  toRecordingCategory,
  toRawRecording,
  toSong,
  toUser,
  toUserPoint,
  toRawNews,
  toRawGroup,
  toRawParticipant,
  toRawParticipantAdminEdit,
  toRawPerson,
  toRawPilgrimage,
  toRawSong,
} from './mappers/index.js'

describe('mapowanie snake_case -> camelCase', () => {
  it('mapuje pielgrzymkę', () => {
    const result = toPilgrimage({
      id: 'p1',
      name: 'Pielgrzymka 2026',
      slug: 'pielgrzymka-2026',
      edition: 2026,
      start_date: '2026-08-15',
      end_date: '2026-08-20',
      status: 'published',
      enrollment_open: true,
      enrollment_opens_at: '2026-01-01',
      collect_pesel: false,
      retention_months: 12,
      ical_token: 'token-abc',
      updated: '2026-02-02 10:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.startDate).toBe('2026-08-15')
    expect(result.data.enrollmentOpen).toBe(true)
    expect(result.data.enrollmentOpensAt).toBe('2026-01-01')
    expect(result.data.collectPesel).toBe(false)
    expect(result.data.retentionMonths).toBe(12)
    expect(result.data.icalToken).toBe('token-abc')
    expect(result.data.updatedAt).toBe('2026-02-02 10:00:00.000Z')
  })

  it('mapuje czat pielgrzymki: chat_disabled -> chatDisabled', () => {
    const result = toPilgrimage({
      id: 'p1',
      name: 'Pielgrzymka 2026',
      slug: 'pielgrzymka-2026',
      edition: 2026,
      start_date: '2026-08-15',
      end_date: '2026-08-20',
      status: 'published',
      enrollment_open: true,
      collect_pesel: false,
      retention_months: 12,
      chat_disabled: true,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.chatDisabled).toBe(true)
  })

  it('brak chat_disabled (stary cache/API) = czat włączony', () => {
    const result = toPilgrimage({
      id: 'p1',
      name: 'Pielgrzymka 2026',
      slug: 'pielgrzymka-2026',
      edition: 2026,
      start_date: '2026-08-15',
      end_date: '2026-08-20',
      status: 'published',
      enrollment_open: true,
      collect_pesel: false,
      retention_months: 12,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.chatDisabled).toBe(false)
  })

  it('toRawPilgrimage zapisuje chat_disabled', () => {
    expect(toRawPilgrimage({ name: 'Pielgrzymka', chatDisabled: true })).toMatchObject({
      chat_disabled: true,
    })
    expect(toRawPilgrimage({ name: 'Pielgrzymka', chatDisabled: false })).toMatchObject({
      chat_disabled: false,
    })
  })

  it('mapuje publiczny podzbiór pielgrzymki do zapisu gościa', () => {
    const result = toPublicPilgrimage({
      id: 'p1',
      name: 'Pielgrzymka 2026',
      slug: 'pielgrzymka-2026',
      start_date: '2026-08-15',
      end_date: '2026-08-20',
      enrollment_open: true,
      enrollment_opens_at: '2026-01-01',
      enrollment_closes_at: '2026-07-31',
      privacy_policy_url: 'https://example.org/rodo',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data).toEqual({
      id: 'p1',
      name: 'Pielgrzymka 2026',
      slug: 'pielgrzymka-2026',
      startDate: '2026-08-15',
      endDate: '2026-08-20',
      enrollmentOpen: true,
      enrollmentOpensAt: '2026-01-01',
      enrollmentClosesAt: '2026-07-31',
      privacyPolicyUrl: 'https://example.org/rodo',
    })
  })

  it('mapuje uczestnika wraz ze zgodami', () => {
    const result = toParticipant({
      id: 'u1',
      pilgrimage: 'p1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      birth_date: '1990-01-01',
      military_unit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      shirt_size: 'M',
      health_notes: 'alergia',
      emergency_contact_name: 'Anna',
      emergency_contact_phone: '987654321',
      status: 'confirmed',
      consent_processing: true,
      consent_health: true,
      consent_image: false,
      consent_version: '2026-01',
      consent_at: '2026-02-01T10:00:00Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.firstName).toBe('Jan')
    expect(result.data.lastName).toBe('Kowalski')
    expect(result.data.birthDate).toBe('1990-01-01')
    expect(result.data.militaryUnit).toBe('1 Brygada Pancerna')
    expect(result.data.rank).toBe('kapral')
    expect(result.data.position).toBe('dowódca drużyny')
    expect(result.data.shirtSize).toBe('M')
    expect(result.data.emergencyContactName).toBe('Anna')
    expect(result.data.emergencyContactPhone).toBe('987654321')
    expect(result.data.status).toBe('confirmed')
    expect(result.data.consentProcessing).toBe(true)
    expect(result.data.consentHealth).toBe(true)
    expect(result.data.consentVersion).toBe('2026-01')
  })

  it('mapuje własny typ zgody i relację użytkownika', () => {
    const result = toParticipant({
      id: 'u1',
      pilgrimage: 'p1',
      user: 'usr1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      status: 'pending',
      consent_custom_type: 'Zgoda na SMS',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.consentCustomType).toBe('Zgoda na SMS')
    expect(result.data.user).toBe('usr1')
  })

  it('mapuje uczestnika bez pól wojskowych (rekordy historyczne)', () => {
    const result = toParticipant({
      id: 'u1',
      pilgrimage: 'p1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      status: 'pending',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.militaryUnit).toBeUndefined()
    expect(result.data.rank).toBeUndefined()
    expect(result.data.position).toBeUndefined()
  })

  it('mapuje znaczniki czasu uczestnika potrzebne do wykrycia konfliktu', () => {
    const result = toParticipant({
      id: 'u1',
      pilgrimage: 'p1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      status: 'pending',
      created: '2026-02-01 10:00:00.000Z',
      updated: '2026-02-02 10:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.createdAt).toBe('2026-02-01 10:00:00.000Z')
    expect(result.data.updatedAt).toBe('2026-02-02 10:00:00.000Z')
  })

  it('mapuje pieśń z liniami i tagami', () => {
    const result = toSong({
      id: 's1',
      pilgrimage: 'p1',
      slug: 'barka',
      title: 'Barka',
      author: 'Stanisław',
      tags: ['Maryjne'],
      lines: [{ text: 'Witaj', chords: 'C G' }],
      sort_order: 3,
      is_published: false,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.tags).toEqual(['Maryjne'])
    expect(result.data.lines).toEqual([{ text: 'Witaj', chords: 'C G' }])
    expect(result.data.sortOrder).toBe(3)
    expect(result.data.isPublished).toBe(false)
  })

  it('mapuje pieśń z tags: null na undefined (nie odrzuca rekordu z PocketBase)', () => {
    const result = toSong({
      id: 's-null-tags',
      pilgrimage: 'p1',
      slug: 'null-tags',
      title: 'Pieśń bez tagów',
      tags: null,
      lines: [{ text: 'Zwrotka', chords: '' }],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.tags).toBeUndefined()
  })

  it('mapuje proweniencję pieśni i domyślnie ustawia unknown', () => {
    const result = toSong({
      id: 's1',
      pilgrimage: 'p1',
      slug: 'bog-sie-rodzi',
      title: 'Bóg się rodzi',
      lines: [{ text: 'Bóg się rodzi', chords: 'D' }],
      author_text: 'Franciszek Karpiński',
      death_dates: '1741–1825',
      source_name: 'Śpiewnik kościelny 1838',
      source_url: 'https://example.org/zrodlo',
      source_accessed_at: '2026-10-25 00:00:00.000Z',
      license_status: 'public_domain',
      verified_at: '2026-10-26 00:00:00.000Z',
      verified_by: 'recenzent',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.provenance?.authorText).toBe('Franciszek Karpiński')
    expect(result.data.provenance?.licenseStatus).toBe('public_domain')
    expect(result.data.provenance?.sourceUrl).toBe('https://example.org/zrodlo')
    expect(result.data.provenance?.sourceAccessedAt).toBe('2026-10-25')
    expect(result.data.provenance?.verifiedAt).toBe('2026-10-26')
    expect(result.data.provenance?.verifiedBy).toBe('recenzent')
  })

  it('mapuje brak statusu licencji na unknown', () => {
    const result = toSong({
      id: 's1',
      pilgrimage: 'p1',
      slug: 'x',
      title: 'X',
      lines: [{ text: 'la', chords: '' }],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.provenance?.licenseStatus).toBe('unknown')
  })

  it('mapuje modlitwę, dzień planu i wydarzenie', () => {
    const prayer = toPrayer({
      id: 'pr1',
      pilgrimage: 'p1',
      slug: 'ojcze',
      title: 'Ojcze',
      body: 'Tekst',
    })
    expect(prayer.ok && prayer.data.body).toBe('Tekst')

    const day = toPlanDay({
      id: 'd1',
      pilgrimage: 'p1',
      date: '2026-08-15',
      day_number: 1,
    })
    expect(day.ok && day.data.dayNumber).toBe(1)

    const event = toEvent({
      id: 'e1',
      pilgrimage: 'p1',
      day: 'd1',
      slug: 'msza',
      title: 'Msza',
      type: 'mass',
      starts_at: '2026-08-15T06:00:00Z',
      ends_at: '2026-08-15T07:00:00Z',
      place_name: 'Bazylika',
      contact_role: 'Kapelan',
      sort_order: 2,
      groups: ['g1', 'g2'],
    })
    expect(event.ok).toBe(true)
    if (!event.ok) return
    expect(event.data.startsAt).toBe('2026-08-15T06:00:00Z')
    expect(event.data.endsAt).toBe('2026-08-15T07:00:00Z')
    expect(event.data.placeName).toBe('Bazylika')
    expect(event.data.contactRole).toBe('Kapelan')
    expect(event.data.sortOrder).toBe(2)
    expect(event.data.groups).toEqual(['g1', 'g2'])
  })

  it('mapuje punkt mapy, użytkownika i ulubione', () => {
    const point = toMapPoint({
      id: 'mp1',
      pilgrimage: 'p1',
      name: 'Kaplica',
      lat: 52.1,
      lng: 21.2,
    })
    expect(point.ok).toBe(true)

    const user = toUser({
      id: 'usr1',
      email: 'jan@example.com',
      role: 'admin',
      active_pilgrimage: 'p1',
      consent_marketing: true,
      last_login_at: '2026-03-01T08:00:00Z',
    })
    expect(user.ok).toBe(true)
    if (!user.ok) return
    expect(user.data.role).toBe('admin')
    expect(user.data.activePilgrimage).toBe('p1')
    expect(user.data.consentMarketing).toBe(true)
    expect(user.data.lastLoginAt).toBe('2026-03-01T08:00:00Z')

    const guardian = toUser({
      id: 'usr9',
      email: 'opiekun@example.com',
      role: 'opiekun',
      guardian_group: 'g1',
    })
    expect(guardian.ok).toBe(true)
    if (!guardian.ok) return
    expect(guardian.data.role).toBe('opiekun')

    const favorite = toFavorite({
      id: 'f1',
      user: 'usr1',
      pilgrimage: 'p1',
      item_type: 'prayer',
      item_id: 'pr1',
    })
    expect(favorite.ok && favorite.data.itemType).toBe('prayer')
    expect(favorite.ok && favorite.data.itemId).toBe('pr1')
  })

  it('mapuje grupę, punkt użytkownika, subskrypcję push, log i e-mail', () => {
    const group = toGroup({ id: 'g1', pilgrimage: 'p1', name: 'Biało-czerwona', color: '#fff' })
    expect(group.ok && group.data.color).toBe('#fff')

    const userPoint = toUserPoint({
      id: 'up1',
      user: 'usr1',
      pilgrimage: 'p1',
      name: 'Mój punkt',
      lat: 1,
      lng: 2,
    })
    expect(userPoint.ok && userPoint.data.name).toBe('Mój punkt')

    const subscription = toPushSubscription({
      id: 'ps1',
      user: 'usr1',
      endpoint: 'https://push.example.com/1',
      p256dh: 'key',
      auth: 'secret',
      user_agent: 'Firefox',
    })
    expect(subscription.ok && subscription.data.p256dh).toBe('key')
    expect(subscription.ok && subscription.data.userAgent).toBe('Firefox')

    const log = toAccessLog({
      id: 'al1',
      user: 'usr1',
      pilgrimage: 'p1',
      action: 'list_participants',
      record_count: 12,
    })
    expect(log.ok && log.data.action).toBe('list_participants')
    expect(log.ok && log.data.recordCount).toBe(12)

    for (const action of ['export_own_data', 'delete_user'] as const) {
      const mapped = toAccessLog({ id: `al-${action}`, action, record_count: 1 })
      expect(mapped.ok, action).toBe(true)
      if (mapped.ok) expect(mapped.data.action).toBe(action)
    }

    const email = toEmailMessage({
      id: 'em1',
      to: 'jan@example.com',
      template: 'otp',
      status: 'sent',
      attempts: 1,
    })
    expect(email.ok && email.data.template).toBe('otp')
    expect(email.ok && email.data.attempts).toBe(1)
  })

  it('mapuje ogłoszenie i osobę/kontakt', () => {
    const news = toNews({
      id: 'n1',
      pilgrimage: 'p1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      excerpt: 'Krótko',
      image: 'plakat.jpg',
      image_url: 'https://example.org/plakat.jpg',
      file: 'regulamin.pdf',
      file_url: 'https://example.org/regulamin.pdf',
      link_url: 'https://example.org/szczegoly',
      is_published: true,
      published_at: '2026-08-01 08:00:00.000Z',
      author_name: 'Anna Nowak',
      author_phone: '000000000',
      sort_order: 2,
      created: '2026-07-01 10:00:00.000Z',
    })
    const person = toPerson({
      id: 'o1',
      pilgrimage: 'p1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
      notes: 'Kontakt telefoniczny',
      sort_order: 1,
    })

    expect(news.ok && news.data.isPublished).toBe(true)
    expect(news.ok && news.data.imageUrl).toBe('https://example.org/plakat.jpg')
    expect(news.ok && news.data.image).toBe('plakat.jpg')
    expect(news.ok && news.data.file).toBe('regulamin.pdf')
    expect(news.ok && news.data.fileUrl).toBe('https://example.org/regulamin.pdf')
    expect(news.ok && news.data.publishedAt).toBe('2026-08-01 08:00:00.000Z')
    expect(news.ok && news.data.authorName).toBe('Anna Nowak')
    expect(person.ok && person.data.name).toBe('Jan Kowalski')
    expect(person.ok && person.data.role).toBe('przewodnik')
    expect(person.ok && person.data.sortOrder).toBe(1)
  })

  it('mapuje dokument z plikiem ze storage i fallbackiem URL', () => {
    const doc = toPilgrimageDocument({
      id: 'd1',
      pilgrimage: 'p1',
      name: 'Regulamin',
      description: 'Do pobrania',
      file: 'regulamin.pdf',
      file_url: 'https://example.org/regulamin.pdf',
      is_published: true,
      sort_order: 1,
    })

    expect(doc.ok).toBe(true)
    if (!doc.ok) return
    expect(doc.data.file).toBe('regulamin.pdf')
    expect(doc.data.fileUrl).toBe('https://example.org/regulamin.pdf')
    expect(doc.data.isPublished).toBe(true)

    const withoutFile = toPilgrimageDocument({
      id: 'd2',
      pilgrimage: 'p1',
      name: 'Link',
      is_published: false,
    })
    expect(withoutFile.ok).toBe(true)
    if (!withoutFile.ok) return
    expect(withoutFile.data.file).toBeUndefined()
  })
})

describe('mapowanie camelCase -> snake_case (zapis)', () => {
  it('buduje rekord pieśni w nazwy pól z bazy', () => {
    const raw = toRawSong({
      pilgrimage: 'p1',
      slug: 'barka',
      title: 'Barka',
      sortOrder: 3,
      isPublished: true,
    })

    expect(raw).toEqual({
      pilgrimage: 'p1',
      slug: 'barka',
      title: 'Barka',
      sort_order: 3,
      is_published: true,
    })
  })

  it('buduje pola proweniencji w snake_case', () => {
    const raw = toRawSong({
      pilgrimage: 'p1',
      slug: 'x',
      title: 'X',
      provenance: {
        authorText: 'Autor',
        authorMusic: 'Melodia',
        deathDates: '1900',
        sourceName: 'Źródło',
        sourceUrl: 'https://example.org',
        sourceAccessedAt: '2026-10-25',
        licenseStatus: 'public_domain',
        verifiedAt: '2026-10-25',
        verifiedBy: 'recenzent',
        verificationNote: 'OK',
      },
    })

    expect(raw.author_text).toBe('Autor')
    expect(raw.author_music).toBe('Melodia')
    expect(raw.death_dates).toBe('1900')
    expect(raw.source_url).toBe('https://example.org')
    expect(raw.source_accessed_at).toBe('2026-10-25')
    expect(raw.license_status).toBe('public_domain')
    expect(raw.verified_by).toBe('recenzent')
  })

  it('buduje rekord uczestnika w nazwy pól z bazy', () => {
    const raw = toRawParticipant({
      pilgrimageId: 'p1',
      userId: 'u1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      militaryUnit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      emergencyContactName: 'Anna',
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })

    expect(raw.first_name).toBe('Jan')
    expect(raw.last_name).toBe('Kowalski')
    expect(raw.pilgrimage).toBe('p1')
    expect(raw.user).toBe('u1')
    expect(raw.military_unit).toBe('1 Brygada Pancerna')
    expect(raw.rank).toBe('kapral')
    expect(raw.position).toBe('dowódca drużyny')
    expect(raw.emergency_contact_name).toBe('Anna')
    expect(raw.consent_processing).toBe(true)
    expect(raw.health_notes).toBeUndefined()
  })

  it('pomija user w zapisie anonimowym', () => {
    const raw = toRawParticipant({
      pilgrimageId: 'p1',
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })

    expect(raw.user).toBeUndefined()
  })

  it('buduje PATCH organizatora tylko z podanych pól; null czyści pole', () => {
    const raw = toRawParticipantAdminEdit({
      status: 'confirmed',
      groupId: null,
      notes: 'Zgłoszenie telefoniczne',
    })

    expect(raw).toEqual({
      status: 'confirmed',
      group: '',
      notes: 'Zgłoszenie telefoniczne',
    })
  })

  it('buduje PATCH organizatora z polami formularza zapisu (snake_case)', () => {
    const raw = toRawParticipantAdminEdit({
      firstName: 'Jan',
      lastName: 'Kowalski',
      email: 'jan@example.com',
      phone: '600100200',
      birthDate: '1990-05-12',
      militaryUnit: '1 Brygada',
      rank: 'kapral',
      position: 'dowódca',
    })

    expect(raw).toEqual({
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '600100200',
      birth_date: '1990-05-12',
      military_unit: '1 Brygada',
      rank: 'kapral',
      position: 'dowódca',
    })
  })

  it('mapuje opiekuna grupy z relacji leader_participant i z powrotem', () => {
    const group = toGroup({
      id: 'g1',
      pilgrimage: 'p1',
      name: 'Biało-czerwona',
      leader_participant: 'u-9',
      leader_name: 'Jan Kowalski',
    })
    expect(group.ok && group.data.leaderParticipantId).toBe('u-9')
    expect(group.ok && group.data.leaderName).toBe('Jan Kowalski')
    expect(toRawGroup({ pilgrimage: 'p1', name: 'G', leaderParticipantId: 'u-9' })).toEqual({
      pilgrimage: 'p1',
      name: 'G',
      leader_participant: 'u-9',
    })
  })

  it('buduje rekord ogłoszenia i osoby w snake_case, pomijając puste pola', () => {
    const news = toRawNews({
      pilgrimage: 'p1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      imageUrl: 'https://example.org/plakat.jpg',
      isPublished: false,
      sortOrder: 2,
    })
    const person = toRawPerson({
      pilgrimage: 'p1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
    })

    expect(news).toEqual({
      pilgrimage: 'p1',
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00',
      image_url: 'https://example.org/plakat.jpg',
      is_published: false,
      sort_order: 2,
    })
    expect(person).toEqual({
      pilgrimage: 'p1',
      name: 'Jan Kowalski',
      role: 'przewodnik',
      email: 'jan@example.com',
    })
  })
})

describe('rekordy niezgodne z kontraktem', () => {
  it('odrzuca pusty rekord i nie rzuca wyjątku', () => {
    const result = toSong({})

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('validation')
    expect(result.error.retryable).toBe(false)
    expect(result.error.details?.[0]?.messageKey).toBe('validation.record')
  })

  it('odrzuca rekord bez wymaganego pola', () => {
    const result = toSong({ id: 'zla', pilgrimage: 'p1', slug: 'x' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.details?.some((detail) => detail.path.includes('title'))).toBe(true)
  })

  it('nie zamienia braku współrzędnych na NaN', () => {
    const result = toMapPoint({ id: 'mp1', pilgrimage: 'p1', name: 'Kaplica' })

    expect(result.ok).toBe(false)
  })

  it('odrzuca rekord o nieznanym statusie uczestnika', () => {
    const result = toParticipant({
      id: 'u1',
      pilgrimage: 'p1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: 'jan@example.com',
      phone: '123456789',
      status: 'nie_ma_takiego',
    })

    expect(result.ok).toBe(false)
  })

  it('odrzuca ogłoszenie bez treści i osobę bez imienia', () => {
    expect(toNews({ id: 'n1', pilgrimage: 'p1', title: 'Zbiórka' }).ok).toBe(false)
    expect(toPerson({ id: 'o1', pilgrimage: 'p1' }).ok).toBe(false)
  })

  it('nieznany typ wydarzenia mapuje się na "other", a nie na błąd', () => {
    const result = toEvent({
      id: 'e1',
      pilgrimage: 'p1',
      day: 'd1',
      slug: 'x',
      title: 'Coś',
      type: 'nieznany',
      starts_at: '2026-08-15T06:00:00Z',
    })

    expect(result.ok).toBe(true)
    expect(result.ok && result.data.type).toBe('other')
  })

  it('mapuje trasę mapy (from/to jako relacje do punktów)', () => {
    const result = toMapRoute({
      id: 'r1',
      pilgrimage: 'p1',
      name: 'Szlak kaplic',
      description: 'Dzień pierwszy',
      from: 'mp1',
      to: 'mp2',
      is_published: true,
      sort_order: 1,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.name).toBe('Szlak kaplic')
    expect(result.data.from).toBe('mp1')
    expect(result.data.to).toBe('mp2')
    expect(result.data.isPublished).toBe(true)
    expect(result.data.sortOrder).toBe(1)
  })

  it('odrzuca trasę bez punktów końcowych', () => {
    expect(toMapRoute({ id: 'r1', pilgrimage: 'p1', name: 'Szlak' }).ok).toBe(false)
  })

  it('odrzuca nagranie ze statusem spoza listy (ADR-0069)', () => {
    expect(toRecording({ id: 'n1', category: 'c1', title: 'Stacja I', status: 'done' }).ok).toBe(false)
  })
})

describe('nagrania (ADR-0069)', () => {
  it('mapuje nagranie gotowe do odtworzenia', () => {
    const recording = toRecording({
      id: 'n1',
      category: 'c1',
      title: 'Stacja I',
      description: 'Droga Krzyżowa',
      sort_order: 2,
      audio: 'stacja-1_abc.m4a',
      duration_s: 312.5,
      size_bytes: 2_500_000,
      status: 'ready',
      error: '',
      created: '2026-12-01 10:00:00.000Z',
      updated: '2026-12-02 10:00:00.000Z',
    })

    expect(recording).toEqual({
      ok: true,
      data: {
        id: 'n1',
        category: 'c1',
        title: 'Stacja I',
        description: 'Droga Krzyżowa',
        sortOrder: 2,
        audio: 'stacja-1_abc.m4a',
        durationS: 312.5,
        sizeBytes: 2_500_000,
        status: 'ready',
        error: undefined,
        createdAt: '2026-12-01 10:00:00.000Z',
        updatedAt: '2026-12-02 10:00:00.000Z',
      },
    })
  })

  it('zapisuje tylko pola edytowalne przez organizatora', () => {
    expect(toRawRecording({ category: 'c1', title: 'Stacja I', sortOrder: 1, status: 'ready' })).toEqual({
      category: 'c1',
      title: 'Stacja I',
      sort_order: 1,
    })
  })

  it('kategoria bez pielgrzymki jest wspólna', () => {
    const category = toRecordingCategory({ id: 'c1', name: 'Wspólne', sort_order: 1 })
    expect(category.ok).toBe(true)
    if (!category.ok) return
    expect(category.data.pilgrimage).toBeUndefined()
  })
})
