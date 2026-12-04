import { describe, expect, it } from 'vitest'
import { COLLECTIONS } from './constants.js'
import {
  buildPinExpiresAt,
  toChatDirectoryResponse,
  toChatMessage,
  toChatPin,
  toChatPoll,
  toChatPollVote,
  toChatReaction,
  toChatRoom,
  toChatRoomKey,
  toChatRoomPref,
  toChatUserKey,
  toRawChatMessage,
} from './mappers/index.js'
import {
  chatMessageBodySchema,
  chatPinCreateSchema,
  chatPollSchema,
  chatPollVoteSchema,
  chatReactionSchema,
  chatSendSchema,
} from './validation.js'

describe('chat constants', () => {
  it('zawiera nazwy kolekcji czatu', () => {
    expect(COLLECTIONS.chatRooms).toBe('chat_rooms')
    expect(COLLECTIONS.chatMessages).toBe('chat_messages')
    expect(COLLECTIONS.chatReactions).toBe('chat_reactions')
    expect(COLLECTIONS.chatPolls).toBe('chat_polls')
    expect(COLLECTIONS.chatPollVotes).toBe('chat_poll_votes')
    expect(COLLECTIONS.chatPushOutbox).toBe('chat_push_outbox')
    expect(COLLECTIONS.chatPins).toBe('chat_pins')
    expect(COLLECTIONS.chatRoomPrefs).toBe('chat_room_prefs')
  })
})

describe('chat mappers', () => {
  it('mapuje pokój czatu i wnioskuje roomType', () => {
    const res = toChatRoom({
      id: 'r1',
      pilgrimage: 'p1',
      group: '',
      name: 'Pokój pielgrzymki',
      last_message_at: '2026-08-15T10:00:00Z',
      created: '2026-08-01T10:00:00Z',
      updated: '2026-08-15T10:00:00Z',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.pilgrimage).toBe('p1')
    expect(res.data.group).toBeUndefined()
    expect(res.data.roomType).toBe('pilgrimage')
    expect(res.data.dmParticipants).toEqual([])
    expect(res.data.name).toBe('Pokój pielgrzymki')
    expect(res.data.lastMessageAt).toBe('2026-08-15T10:00:00Z')
  })

  it('mapuje pokój direct (DM) z uczestnikami i etykietami', () => {
    const res = toChatRoom({
      id: 'dm1',
      pilgrimage: 'p1',
      group: '',
      room_type: 'direct',
      dm_participants: ['u1', 'u2'],
      dm_pair_key: 'p1:u1:u2',
      dm_labels: { u1: 'Jan K.', u2: 'Anna N.' },
      name: 'Jan K. / Anna N.',
      description: 'Rozmowa 1-na-1',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.roomType).toBe('direct')
    expect(res.data.dmParticipants).toEqual(['u1', 'u2'])
    expect(res.data.dmLabels).toEqual({ u1: 'Jan K.', u2: 'Anna N.' })
    expect(res.data.description).toBe('Rozmowa 1-na-1')
  })

  it('mapuje wiadomość czatu z cytowaniem, wzmiankami i metadanymi systemowymi', () => {
    const res = toChatMessage({
      id: 'm1',
      room: 'r1',
      author: 'u1',
      author_name: 'Jan K.',
      body: 'Cześć https://example.com',
      type: 'text',
      attachments: [],
      link_urls: ['https://example.com'],
      poll: '',
      pilgrimage: 'p1',
      group: 'g1',
      room_type: 'group',
      reply_to: 'm0',
      reply_preview: 'Poprzednia wiadomość',
      reply_author_name: 'Anna N.',
      mentions: ['all', 'u2'],
      created: '2026-08-15T10:00:00Z',
      updated: '2026-08-15T10:00:00Z',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.authorName).toBe('Jan K.')
    expect(res.data.body).toBe('Cześć https://example.com')
    expect(res.data.linkUrls).toEqual(['https://example.com'])
    expect(res.data.group).toBe('g1')
    expect(res.data.poll).toBeUndefined()
    expect(res.data.replyTo).toBe('m0')
    expect(res.data.replyPreview).toBe('Poprzednia wiadomość')
    expect(res.data.replyAuthorName).toBe('Anna N.')
    expect(res.data.mentions).toEqual(['all', 'u2'])
    expect(res.data.created).toBe('2026-08-15T10:00:00Z')

    const spaceCreated = toChatMessage({
      id: 'm2',
      room: 'r1',
      author: 'u1',
      author_name: 'Jan K.',
      body: 'Spacja',
      type: 'text',
      pilgrimage: 'p1',
      created: '2026-08-15 12:30:00.000Z',
      updated: '2026-08-15 12:30:05.000Z',
    })
    expect(spaceCreated.ok).toBe(true)
    if (spaceCreated.ok) {
      expect(spaceCreated.data.created).toBe('2026-08-15T12:30:00.000Z')
      expect(spaceCreated.data.updated).toBe('2026-08-15T12:30:05.000Z')
    }

    const sys = toChatMessage({
      id: 'm-sys',
      room: 'r1',
      author: 'u1',
      author_name: 'Organizator',
      body: 'Udostępniono historię (3 wiadomości)',
      type: 'system',
      pilgrimage: 'p1',
      system_kind: 'history_shared',
      system_meta: { sharedBy: 'Organizator', count: 3 },
    })
    expect(sys.ok).toBe(true)
    if (!sys.ok) return
    expect(sys.data.type).toBe('system')
    expect(sys.data.systemKind).toBe('history_shared')
    expect(sys.data.systemMeta).toEqual({ sharedBy: 'Organizator', count: 3 })

    const att = toChatMessage({
      id: 'm_att',
      room: 'r1',
      author: 'u1',
      author_name: 'Organizator',
      body: 'Sprawdzenie obecności: Zbiórka',
      type: 'text',
      pilgrimage: 'p1',
      link_urls: null,
      system_kind: 'attendance',
      system_meta: { checkId: 'c1', title: 'Zbiórka', deadline: '2026-11-27T18:00:00.000Z' },
    })
    expect(att.ok).toBe(true)
    if (!att.ok) return
    expect(att.data.systemKind).toBe('attendance')
    expect(att.data.systemMeta?.checkId).toBe('c1')
  })

  it('mapuje przypięcie / ogłoszenie / przypomnienie (chat_pins)', () => {
    const res = toChatPin({
      id: 'pin1',
      room: 'r1',
      message: 'm1',
      pilgrimage: 'p1',
      group: 'g1',
      room_type: 'group',
      kind: 'reminder',
      title: 'Zbiórka o 7:00',
      body: 'Przy bramie zachodniej',
      map_point: 'mp1',
      author: 'u1',
      author_name: 'Jan K.',
      expires_at: '2026-08-16 07:00:00.000Z',
      event_at: '2026-08-15 19:00:00.000Z',
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.kind).toBe('reminder')
    expect(res.data.title).toBe('Zbiórka o 7:00')
    expect(res.data.mapPoint).toBe('mp1')
    expect(res.data.expiresAt).toBe('2026-08-16T07:00:00.000Z')
    expect(res.data.eventAt).toBe('2026-08-15T19:00:00.000Z')
  })

  it('mapuje preferencje pokoju (w tym folder i kolor) oraz katalog RODO DM', () => {
    const pref = toChatRoomPref({
      id: 'pref1',
      room: 'r1',
      user: 'u1',
      muted: true,
      folder: 'Grupa X',
      color: 'teal',
      last_shared_at: '2026-08-15T10:00:00Z',
    })
    expect(pref.ok).toBe(true)
    if (!pref.ok) return
    expect(pref.data.muted).toBe(true)
    expect(pref.data.folder).toBe('Grupa X')
    expect(pref.data.color).toBe('teal')

    const unknownColor = toChatRoomPref({
      id: 'pref2',
      room: 'r1',
      user: 'u1',
      muted: false,
      color: 'rainbow',
    })
    expect(unknownColor.ok).toBe(true)
    if (unknownColor.ok) expect(unknownColor.data.color).toBe('')

    const dir = toChatDirectoryResponse({
      items: [
        {
          userId: 'u2',
          displayName: 'Anna N.',
          roleLabel: 'Uczestnik',
          groupId: 'g1',
          groupName: 'Grupa 1',
          isStaff: false,
          contactPhone: '',
        },
      ],
      pilgrimagePhone: '+48221002030',
      groupPhones: { g1: '+48500600700' },
    })
    expect(dir.ok).toBe(true)
    if (!dir.ok) return
    expect(dir.data.items[0]?.displayName).toBe('Anna N.')
    expect(dir.data.groupPhones.g1).toBe('+48500600700')
  })

  it('mapuje reakcję', () => {
    const res = toChatReaction({ id: 'x1', message: 'm1', user: 'u1', emoji: '👍', created: '2026-01-01' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.emoji).toBe('👍')
  })

  it('mapuje ankietę i głos', () => {
    const poll = toChatPoll({
      id: 'p1',
      room: 'r1',
      author: 'u1',
      question: 'Gdzie idziemy?',
      options: [
        { id: 'o1', label: 'A' },
        { id: 'o2', label: 'B' },
      ],
      multi: false,
      closes_at: '',
      created: '2026-01-01',
    })
    expect(poll.ok).toBe(true)
    if (!poll.ok) return
    expect(poll.data.options).toHaveLength(2)
    expect(poll.data.multi).toBe(false)

    const vote = toChatPollVote({ id: 'v1', poll: 'p1', user: 'u1', option_id: 'o1', created: '2026-01-01' })
    expect(vote.ok).toBe(true)
    if (!vote.ok) return
    expect(vote.data.optionId).toBe('o1')
  })

  it('odrzuca niepoprawny rekord wiadomości', () => {
    const res = toChatMessage({ id: 'm1' })
    expect(res.ok).toBe(false)
  })

  it('tworzy surowy rekord wiadomości z reply_to i mentions', () => {
    expect(
      toRawChatMessage({
        room: 'r1',
        body: '@all hi',
        pilgrimage: 'p1',
        replyTo: 'm0',
        mentions: ['all'],
      }),
    ).toEqual({
      room: 'r1',
      body: '@all hi',
      type: 'text',
      pilgrimage: 'p1',
      reply_to: 'm0',
      mentions: ['all'],
    })
  })
})

describe('chat validation', () => {
  it('akceptuje poprawne wysłanie', () => {
    const res = chatSendSchema.safeParse({ room: 'r1', body: 'ok', pilgrimage: 'p1', replyTo: 'm0' })
    expect(res.success).toBe(true)
  })

  it('waliduje tworzenie przypięcia / ogłoszenia oraz preset wygaśnięcia', () => {
    const okPin = chatPinCreateSchema.safeParse({
      room: 'r1',
      kind: 'announcement',
      title: 'Komunikat',
      body: 'Zbiórka o 6:30',
      expiresPreset: '24h',
    })
    expect(okPin.success).toBe(true)
    const emptyPin = chatPinCreateSchema.safeParse({ room: 'r1', kind: 'pin', body: '' })
    expect(emptyPin.success).toBe(false)

    const base = new Date('2026-08-15T10:00:00.000Z')
    expect(buildPinExpiresAt('24h', base)).toBe('2026-08-16T10:00:00.000Z')
    expect(buildPinExpiresAt('7d', base)).toBe('2026-08-22T10:00:00.000Z')
    expect(buildPinExpiresAt('never', base)).toBe('')
  })

  it('odrzuca reakcję bez emoji', () => {
    const res = chatReactionSchema.safeParse({ message: 'm1', emoji: '' })
    expect(res.success).toBe(false)
  })

  it('odrzuca głos bez optionId', () => {
    const res = chatPollVoteSchema.safeParse({ poll: 'p1', optionId: '' })
    expect(res.success).toBe(false)
  })

  it('odrzuca ankietę z jedną opcją', () => {
    const res = chatPollSchema.safeParse({
      room: 'r1',
      question: 'Q',
      options: [{ id: 'o1', label: 'A' }],
    })
    expect(res.success).toBe(false)
  })

  it('ogranicza długość body', () => {
    expect(chatMessageBodySchema.safeParse('a'.repeat(4001)).success).toBe(false)
  })
})

describe('chat E2E (ADR-0060): model danych', () => {
  it('nazwy kolekcji kluczy', () => {
    expect(COLLECTIONS.chatUserKeys).toBe('chat_user_keys')
    expect(COLLECTIONS.chatKeyBackups).toBe('chat_key_backups')
    expect(COLLECTIONS.chatRoomKeys).toBe('chat_room_keys')
  })

  it('toChatMessage mapuje szyfrogram, iv i wersję klucza; body może być puste', () => {
    const res = toChatMessage({
      id: 'm1',
      room: 'r1',
      author: 'u1',
      author_name: 'Jan K.',
      body: '',
      type: 'text',
      pilgrimage: 'p1',
      ciphertext: 'Y2lwaGVy',
      iv: 'aXY=',
      key_version: 2,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.body).toBe('')
    expect(res.data.ciphertext).toBe('Y2lwaGVy')
    expect(res.data.iv).toBe('aXY=')
    expect(res.data.keyVersion).toBe(2)
  })

  it('wiadomość sprzed szyfrowania ma keyVersion 0 i brak szyfrogramu', () => {
    const res = toChatMessage({
      id: 'm1',
      room: 'r1',
      author: 'u1',
      author_name: 'J',
      body: 'jawna',
      type: 'text',
      pilgrimage: 'p1',
    })
    expect(res.ok && res.data.keyVersion).toBe(0)
    expect(res.ok && res.data.ciphertext).toBeUndefined()
  })

  it('toRawChatMessage przenosi pola szyfrogramu, a body zostaje puste', () => {
    const raw = toRawChatMessage({
      room: 'r1',
      body: '',
      pilgrimage: 'p1',
      ciphertext: 'c',
      iv: 'i',
      keyVersion: 3,
    })
    expect(raw).toMatchObject({ ciphertext: 'c', iv: 'i', key_version: 3, room: 'r1' })
  })

  it('toChatUserKey i toChatRoomKey', () => {
    const uk = toChatUserKey({ id: 'k1', user: 'u1', public_key: 'AAA' })
    expect(uk.ok && uk.data).toEqual({ id: 'k1', user: 'u1', publicKey: 'AAA' })
    const rk = toChatRoomKey({
      id: 'k2',
      room: 'r1',
      user: 'u1',
      key_version: 1,
      wrapped_key: 'W',
      created_by: 'u2',
      epoch_root: true,
    })
    expect(rk.ok && rk.data).toEqual({
      id: 'k2',
      room: 'r1',
      user: 'u1',
      keyVersion: 1,
      wrappedKey: 'W',
      createdBy: 'u2',
      epochRoot: true,
    })
    expect(toChatRoomKey({ id: 'k2', room: 'r1' }).ok).toBe(false)
  })
})
