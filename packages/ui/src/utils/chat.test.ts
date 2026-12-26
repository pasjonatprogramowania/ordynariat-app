import { describe, expect, it } from 'vitest'
import {
  searchMessages,
  attachmentExtension,
  buildPinIcs,
  classifyAttachmentKind,
  determineMessageTypeForFiles,
  displayAttachmentName,
  extractMentionsFromBody,
  formatFileSize,
  getRoomDisplayName,
  isPinActive,
  messageMentionsUser,
  parseBodySegments,
  attachmentEntries,
  hasLockedAttachments,
  getDirectPeerId,
} from './chat.js'
import type { ChatMessage, ChatRoom } from '@ordynariat/shared'

describe('getDirectPeerId (issue #370: awatar rozmówcy w DM)', () => {
  const dm = (dmParticipants: string[]): ChatRoom => ({
    id: 'r-dm',
    pilgrimage: 'pg1',
    roomType: 'direct',
    dmParticipants,
    name: '',
  })

  it('zwraca uid rozmówcy w rozmowie 1-na-1', () => {
    expect(getDirectPeerId(dm(['u-me', 'u-2']), 'u-me')).toBe('u-2')
  })

  it('bez zalogowanego użytkownika nie zgaduje rozmówcy', () => {
    expect(getDirectPeerId(dm(['u-me', 'u-2']), '')).toBeUndefined()
  })

  it('zwraca undefined dla pokoju grupowego', () => {
    const group: ChatRoom = { ...dm(['u-me', 'u-2']), roomType: 'pilgrimage' }

    expect(getDirectPeerId(group, 'u-me')).toBeUndefined()
  })

  it('zwraca undefined bez pokoju albo bez rozmówcy', () => {
    expect(getDirectPeerId(null, 'u-me')).toBeUndefined()
    expect(getDirectPeerId(dm(['u-me', '']), 'u-me')).toBeUndefined()
  })
})

describe('chat UI utils', () => {
  it('oddziela interpunkcję od linku, także bardzo długą, bez zawieszenia', () => {
    expect(parseBodySegments('Zobacz https://example.com/a).')).toEqual([
      { type: 'text', value: 'Zobacz ' },
      { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', value: ').' },
    ])
    const url = `https://example.com/${'!'.repeat(100_000)}x`
    const start = performance.now()
    expect(parseBodySegments(url)).toEqual([{ type: 'link', value: url, href: url }])
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('klasyfikuje załączniki dowolnego typu i mieszane listy plików', () => {
    expect(classifyAttachmentKind('regulamin_abc12def34.pdf')).toBe('pdf')
    expect(classifyAttachmentKind('zdjecie.PNG')).toBe('image')
    expect(classifyAttachmentKind('film.mp4')).toBe('video')
    expect(classifyAttachmentKind('nagranie.mp3')).toBe('audio')
    expect(classifyAttachmentKind('glos.webm', '', 'audio')).toBe('audio')
    expect(classifyAttachmentKind('nagranie.webm', 'video/webm')).toBe('video')
    expect(classifyAttachmentKind('trasa.gpx')).toBe('file')
    expect(classifyAttachmentKind('archiwum.zip')).toBe('file')
    expect(classifyAttachmentKind('bez_rozszerzenia')).toBe('file')

    expect(determineMessageTypeForFiles([{ name: 'a.jpg' }, { name: 'b.webp' }])).toBe('image')
    expect(determineMessageTypeForFiles([{ name: 'a.mp4' }])).toBe('video')
    expect(determineMessageTypeForFiles([{ name: 'a.mp3', type: 'audio/mpeg' }])).toBe('audio')
    expect(determineMessageTypeForFiles([{ name: 'a.pdf' }])).toBe('file')
    expect(determineMessageTypeForFiles([{ name: 'a.png' }, { name: 'b.pdf' }])).toBe('file')
    expect(determineMessageTypeForFiles([{ name: 'trasa.gpx' }])).toBe('file')
  })

  it('czyści sufiks PocketBase z nazwy pliku i formatuje rozszerzenie oraz rozmiar', () => {
    expect(displayAttachmentName('regulamin_a1b2c3d4e5.pdf')).toBe('regulamin.pdf')
    expect(displayAttachmentName('plan_2026.pdf')).toBe('plan_2026.pdf')
    expect(attachmentExtension('regulamin_a1b2c3d4e5.pdf')).toBe('PDF')
    expect(attachmentExtension('trasa.gpx')).toBe('GPX')
    expect(attachmentExtension('plik')).toBe('PLIK')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2 KB')
    expect(formatFileSize(1572864)).toBe('1.5 MB')
  })

  it('parsuje linki i wzmianki bez v-html', () => {
    const segs = parseBodySegments('Hej @JanK sprawdź https://ordynariat.pl/plan zaraz!')
    expect(segs.some((s) => s.type === 'mention' && s.value === '@JanK')).toBe(true)
    expect(segs.some((s) => s.type === 'link' && s.href === 'https://ordynariat.pl/plan')).toBe(true)
  })

  it('wyodrębnia wzmianki @all i dopasowania użytkowników', () => {
    const ids = extractMentionsFromBody('@all oraz @Anna N. uwaga', [
      { userId: 'u2', displayName: 'Anna N.' },
      { userId: 'u3', displayName: 'Jan K.' },
    ])
    expect(ids).toContain('all')
    expect(ids).toContain('u2')
    expect(ids).not.toContain('u3')
  })

  it('rozwija @tag grupy wzmianek do jej członków (ADR-0063)', () => {
    const groups = [{ id: 'g1', room: 'r1', tag: 'autokar-1', members: ['u2', 'u3'] }]
    expect(extractMentionsFromBody('Uwaga @autokar-1 zbiórka', [], [], groups)).toEqual(['u2', 'u3'])
    expect(extractMentionsFromBody('mail@autokar-1.pl', [], [], groups)).toEqual([])
    expect(extractMentionsFromBody('@autokar-10 inna', [], [], groups)).toEqual([])
    expect(extractMentionsFromBody('@all i @autokar-1', [], [], groups)).toEqual(['all', 'u2', 'u3'])
  })

  it('wylicza etykietę pokoju DM dla bieżącego użytkownika', () => {
    const dmRoom = {
      id: 'dm1',
      pilgrimage: 'pg1',
      roomType: 'direct' as const,
      dmParticipants: ['u1', 'u2'],
      dmLabels: { u1: 'Jan K.', u2: 'Anna N.' },
      name: 'Jan K. / Anna N.',
    }
    expect(getRoomDisplayName(dmRoom, 'u1')).toBe('Anna N.')
    expect(getRoomDisplayName(dmRoom, 'u2')).toBe('Jan K.')
  })

  it('sprawdza ważność przypięcia po expiresAt', () => {
    const now = Date.parse('2026-08-15T12:00:00Z')
    expect(
      isPinActive(
        {
          id: 'p1',
          room: 'r1',
          pilgrimage: 'pg1',
          dmParticipants: [],
          kind: 'pin',
          body: 'ok',
          author: 'u1',
          authorName: 'Jan',
        },
        now,
      ),
    ).toBe(true)
    expect(
      isPinActive(
        {
          id: 'p2',
          room: 'r1',
          pilgrimage: 'pg1',
          dmParticipants: [],
          kind: 'pin',
          body: 'old',
          author: 'u1',
          authorName: 'Jan',
          expiresAt: '2026-08-15T11:00:00Z',
        },
        now,
      ),
    ).toBe(false)
    expect(
      isPinActive(
        {
          id: 'p3',
          room: 'r1',
          pilgrimage: 'pg1',
          dmParticipants: [],
          kind: 'pin',
          body: 'new',
          author: 'u1',
          authorName: 'Jan',
          expiresAt: '2026-08-15T14:00:00Z',
        },
        now,
      ),
    ).toBe(true)
  })

  it('buduje poprawny plik .ics dla przypomnienia', () => {
    const ics = buildPinIcs(
      {
        id: 'pin1',
        room: 'r1',
        pilgrimage: 'pg1',
        dmParticipants: [],
        kind: 'reminder',
        title: 'Msza polowa',
        body: 'Zbiórka przy ołtarzu',
        author: 'u1',
        authorName: 'Ks. Marek',
        eventAt: '2026-08-15T07:00:00Z',
      },
      'Grupa 1',
    )
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('SUMMARY:Msza polowa')
    expect(ics).toContain('END:VCALENDAR')
  })

  it('wykrywa czy wiadomość wzmiankuje użytkownika', () => {
    expect(
      messageMentionsUser(
        {
          author: 'u2',
          body: '@all Uwaga',
          mentions: ['all'],
        },
        'u1',
      ),
    ).toBe(true)
  })
})

describe('attachmentEntries (ADR-0062)', () => {
  const msg = (over: Partial<ChatMessage>): ChatMessage => ({
    id: 'm',
    room: 'r',
    author: 'a',
    authorName: 'A',
    body: '',
    type: 'file',
    attachments: [],
    linkUrls: [],
    dmParticipants: [],
    mentions: [],
    pilgrimage: 'p',
    ...over,
  })
  const meta = {
    id: 'file0',
    name: 'Plan dnia.pdf',
    type: 'application/pdf',
    size: 10,
    key: 'k',
    nonce: 'n',
  }

  it('zaszyfrowane: nazwa i typ z koperty, URL z deszyfratora; miniatury nie są osobnymi pozycjami', () => {
    const m = msg({ attachments: ['file0_abcdefghij.bin', 'thumb0_abcdefghij.bin'], encryptedFiles: [meta] })
    const entries = attachmentEntries(m, () => 'https://x/plain', { url: () => 'blob:1' })
    expect(entries).toEqual([{ file: 'Plan dnia.pdf', mime: 'application/pdf', url: 'blob:1', meta }])
  })

  it('jawne (sprzed ADR-0062): jak dotąd, URL z resolvera', () => {
    const m = msg({ attachments: ['plan_abcdefghij.pdf'] })
    expect(attachmentEntries(m, (_m, f) => `https://x/${f}`)).toEqual([
      { file: 'plan_abcdefghij.pdf', mime: '', url: 'https://x/plan_abcdefghij.pdf' },
    ])
    expect(hasLockedAttachments(m)).toBe(false)
  })

  it('szyfrogram bez klucza na urządzeniu: żadnych pozycji .bin do pobrania, stan „zablokowany”', () => {
    const m = msg({ attachments: ['file0_abcdefghij.bin'] })
    expect(attachmentEntries(m, (_m, f) => `https://x/${f}`)).toEqual([])
    expect(hasLockedAttachments(m)).toBe(true)
  })
})

describe('searchMessages (ADR-0063 pkt 2: wyszukiwanie tylko u klienta)', () => {
  const base: ChatMessage = {
    id: 'x',
    room: 'r1',
    author: 'u1',
    authorName: 'Anna N.',
    body: '',
    type: 'text',
    attachments: [],
    linkUrls: [],
    pilgrimage: 'pg1',
    dmParticipants: [],
    mentions: [],
    created: '2026-08-15T07:00:00Z',
  }
  const list: ChatMessage[] = [
    { ...base, id: 'a', body: 'Zbiórka przy Łazienkach o 7:00', created: '2026-08-15T07:00:00Z' },
    { ...base, id: 'b', body: 'Obiad w schronisku', created: '2026-08-15T12:00:00Z' },
    { ...base, id: 'c', body: '', deletedAt: '2026-08-15T12:05:00Z', created: '2026-08-15T12:01:00Z' },
    { ...base, id: 'd', body: 'Zbiórka po obiedzie', created: '2026-08-15T13:00:00Z' },
  ]

  it('bez diakrytyków i wielkości liter, najnowsze pierwsze', () => {
    expect(searchMessages(list, 'ZBIORKA').map((m) => m.id)).toEqual(['d', 'a'])
    expect(searchMessages(list, 'lazienk').map((m) => m.id)).toEqual(['a'])
  })

  it('pomija nagrobki, krótkie i puste zapytania', () => {
    expect(searchMessages(list, '')).toEqual([])
    expect(searchMessages(list, 'z')).toEqual([])
    expect(searchMessages(list.slice(2, 3), 'zbiorka')).toEqual([])
  })
})
