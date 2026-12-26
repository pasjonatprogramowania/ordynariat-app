import type {
  ChatDirectoryEntry,
  ChatMentionGroup,
  ChatMessage,
  ChatPin,
  ChatRoom,
  EncryptedFileMeta,
} from '@ordynariat/shared'
import { normalizeSearchText, safeFileType } from '@ordynariat/shared'

export type ChatBodySegment =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string }
  | { type: 'mention'; value: string }

const URL_OR_MENTION_RE = /(https?:\/\/[^\s<>"')\]]+|@[A-Za-zÀ-ž0-9_.-]{2,40})/g

export function parseBodySegments(text: string): ChatBodySegment[] {
  if (!text) return []
  const out: ChatBodySegment[] = []
  let last = 0
  let match: RegExpExecArray | null
  const re = new RegExp(URL_OR_MENTION_RE)
  while ((match = re.exec(text)) !== null) {
    const raw = match[1]
    if (!raw) continue
    if (match.index > last) {
      out.push({ type: 'text', value: text.slice(last, match.index) })
    }
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      // Pętla zamiast `+$`: długi ciąg interpunkcji nie może zawiesić czatu.
      let end = raw.length
      while ('),.;!?'.includes(raw.charAt(end - 1))) end -= 1
      const clean = raw.slice(0, end)
      const trailing = raw.slice(end)
      out.push({ type: 'link', value: clean, href: clean })
      if (trailing) out.push({ type: 'text', value: trailing })
    } else {
      out.push({ type: 'mention', value: raw })
    }
    last = match.index + raw.length
  }
  if (last < text.length) {
    out.push({ type: 'text', value: text.slice(last) })
  }
  return out.length ? out : [{ type: 'text', value: text }]
}

export function extractMentionsFromBody(
  body: string,
  candidates: Array<Pick<ChatDirectoryEntry, 'userId' | 'displayName'>> = [],
  explicitIds: string[] = [],
  groups: Array<Pick<ChatMentionGroup, 'tag' | 'members'>> = [],
): string[] {
  const out = new Set<string>(explicitIds.filter(Boolean))
  const lower = String(body || '').toLowerCase()
  if (/(^|\s)@(all|wszyscy|wszystkich)\b/i.test(lower)) {
    out.add('all')
  }
  for (const cand of candidates) {
    const clean = cand.displayName.trim().toLowerCase()
    if (!clean) continue
    const firstWord = clean.split(/\s+/)[0] || clean
    if (lower.includes(`@${clean}`) || (firstWord.length >= 2 && lower.includes(`@${firstWord}`))) {
      out.add(cand.userId)
    }
  }
  // ADR-0063: `@tag` rozwija się do członków grupy (serwer i tak odfiltruje obcych).
  for (const g of groups) {
    if (new RegExp(`(^|\\s)@${g.tag}(?![a-z0-9-])`).test(lower)) g.members.forEach((id) => out.add(id))
  }
  return Array.from(out).slice(0, 50)
}

export function getRoomDisplayName(room: ChatRoom, currentUserId: string, fallback = 'Czat'): string {
  if (room.roomType === 'direct') {
    const peerId = room.dmParticipants.find((id) => id && id !== currentUserId)
    if (peerId && room.dmLabels?.[peerId]) return room.dmLabels[peerId]
    if (room.dmLabels) {
      const alt = Object.entries(room.dmLabels).find(([k, v]) => k !== currentUserId && v)
      if (alt?.[1]) return alt[1]
    }
  }
  return room.name || fallback
}

/** Uid rozmówcy w rozmowie 1-na-1 (issue #370: awatar w nagłówku DM). `undefined` dla innych pokojów. */
export function getDirectPeerId(
  room: ChatRoom | null | undefined,
  currentUserId: string,
): string | undefined {
  if (room?.roomType !== 'direct' || !currentUserId) return undefined
  return room.dmParticipants?.find((id) => id && id !== currentUserId) || undefined
}

export function roomInitials(name?: string, fallback = 'Cz'): string {
  const clean = (name || fallback).trim()
  const parts = clean.split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0]
  const second = parts[1]?.[0]
  if (first && second) return `${first}${second}`.toUpperCase()
  return clean.slice(0, 2).toUpperCase() || 'CZ'
}

const PB_DATETIME_SPACE_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$/

export function parseChatDate(value?: string | null): Date | null {
  const raw = (value ?? '').trim()
  if (!raw) return null
  const ms = Date.parse(raw.replace(PB_DATETIME_SPACE_RE, '$1T$2'))
  return Number.isNaN(ms) ? null : new Date(ms)
}

export function formatChatTime(iso?: string, forList = false): string {
  try {
    const d = parseChatDate(iso)
    if (!d) return ''
    if (!forList) {
      return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
    }
    const now = new Date()
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    return sameDay
      ? d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' })
  } catch {
    return ''
  }
}

export function isPinActive(pin: ChatPin, nowMs = Date.now()): boolean {
  if (!pin.expiresAt) return true
  const parsed = parseChatDate(pin.expiresAt)
  if (!parsed) return true
  return parsed.getTime() > nowMs
}

const toIcsStamp = (iso?: string): string => {
  const valid = parseChatDate(iso) ?? new Date()
  return valid
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
}

const escapeIcs = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')

export function buildPinIcs(pin: ChatPin, roomName = 'Pielgrzymka'): string {
  const start = toIcsStamp(pin.eventAt || pin.created)
  const startMs = parseChatDate(pin.eventAt || pin.created)?.getTime() ?? Date.now()
  const end = toIcsStamp(new Date(startMs + 3600 * 1000).toISOString())
  const summary = escapeIcs(pin.title || `Przypomnienie: ${roomName}`)
  const description = escapeIcs(`${pin.body}\n\nPokój: ${roomName}\nAutor: ${pin.authorName}`)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ordynariat Polowy//Pielgrzymka Czat//PL',
    'BEGIN:VEVENT',
    `UID:chat-pin-${pin.id}@ordynariat.pl`,
    `DTSTAMP:${toIcsStamp()}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}

export function downloadPinIcs(pin: ChatPin, roomName?: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const content = buildPinIcs(pin, roomName)
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = `przypomnienie-${pin.id}.ics`
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export function messageMentionsUser(
  m: Pick<ChatMessage, 'mentions' | 'body' | 'author'>,
  userId?: string,
  displayName?: string,
): boolean {
  if (!userId || m.author === userId) return false
  if (Array.isArray(m.mentions)) {
    if (m.mentions.includes('all') || m.mentions.includes(userId)) return true
  }
  const body = String(m.body || '').toLowerCase()
  if (/(^|\s)@(all|wszyscy|wszystkich)\b/i.test(body)) return true
  if (displayName) {
    const first = displayName.trim().toLowerCase().split(/\s+/)[0]
    if (first && first.length >= 2 && body.includes(`@${first}`)) return true
  }
  return false
}

export type ChatAttachmentKind = 'image' | 'video' | 'audio' | 'pdf' | 'file'

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif|ico)$/i
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|mkv|avi|ogv)$/i
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus)$/i
const WEBM_EXT_RE = /\.webm$/i
const PDF_EXT_RE = /\.pdf$/i

export function displayAttachmentName(filename: string): string {
  const raw = String(filename || '').trim()
  if (!raw) return 'plik'
  return raw.replace(/_[a-z0-9]{10}(\.[^./\\]+)$/i, '$1')
}

export function attachmentExtension(filename: string): string {
  const clean = displayAttachmentName(filename)
  const dotIdx = clean.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return 'PLIK'
  return clean.slice(dotIdx + 1).toUpperCase()
}

export function formatFileSize(bytes: number): string {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) {
    const kb = n / 1024
    return `${kb % 1 === 0 ? kb.toFixed(0) : kb.toFixed(1).replace(/\.0$/, '')} KB`
  }
  const mb = n / (1024 * 1024)
  return `${mb.toFixed(1).replace(/\.0$/, '')} MB`
}

export function classifyAttachmentKind(
  filename: string,
  mimeType = '',
  fallbackMessageType?: string,
): ChatAttachmentKind {
  const clean = displayAttachmentName(filename).toLowerCase()
  const mime = String(mimeType || '').toLowerCase()

  if (mime === 'application/pdf' || PDF_EXT_RE.test(clean)) return 'pdf'
  if (mime.startsWith('image/') || IMAGE_EXT_RE.test(clean)) return 'image'
  if (mime.startsWith('audio/') || AUDIO_EXT_RE.test(clean)) return 'audio'
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(clean)) return 'video'
  if (WEBM_EXT_RE.test(clean)) {
    if (fallbackMessageType === 'audio') return 'audio'
    return 'video'
  }
  if (fallbackMessageType === 'image' || fallbackMessageType === 'video' || fallbackMessageType === 'audio') {
    if (!clean.includes('.')) return fallbackMessageType
  }
  return 'file'
}

export function determineMessageTypeForFiles(
  files: Array<{ name: string; type?: string }>,
): 'image' | 'video' | 'audio' | 'file' {
  if (!files.length) return 'file'
  const kinds = new Set(files.map((f) => classifyAttachmentKind(f.name, f.type || '')))
  if (kinds.size === 1) {
    const only = [...kinds][0]
    if (only === 'image' || only === 'video' || only === 'audio') return only
  }
  return 'file'
}

/** Szyfrogram załącznika w magazynie (ADR-0062): `file<i>`/`thumb<i>` + sufiks PocketBase. */
const ENCRYPTED_STORED_RE = /^(file|thumb)\d{1,2}(_[a-z0-9]{10})?\.bin$/i

export interface ChatAttachmentEntry {
  /** Nazwa do wyświetlenia i rozpoznania rodzaju (z koperty albo z magazynu). */
  file: string
  mime: string
  url: string
  meta?: EncryptedFileMeta
}

/**
 * Załączniki wiadomości do wyświetlenia: zaszyfrowane z koperty (URL z deszyfratora, `''` do czasu
 * odszyfrowania), jawne sprzed ADR-0062 jak dotąd. Szyfrogramów `.bin` bez klucza nie pokazujemy.
 */
export function attachmentEntries(
  msg: ChatMessage,
  fileUrlResolver?: (msg: ChatMessage, filename: string) => string,
  decryptor?: { url(msg: ChatMessage, meta: EncryptedFileMeta): string },
): ChatAttachmentEntry[] {
  if (msg.encryptedFiles?.length) {
    return msg.encryptedFiles.map((meta) => ({
      file: meta.name,
      mime: safeFileType(meta.type),
      url: decryptor?.url(msg, meta) ?? '',
      meta,
    }))
  }
  return (msg.attachments || [])
    .filter((name) => !ENCRYPTED_STORED_RE.test(name))
    .map((name) => ({ file: name, mime: '', url: fileUrlResolver ? fileUrlResolver(msg, name) : name }))
}

/**
 * Rodzaj wpisu: zaszyfrowany tylko z bezpiecznego typu (nazwę i typ pisze inny członek pokoju, więc
 * `plan.pdf` z typem `text/html` nie trafi do podglądu PDF), jawny jak dotąd z nazwy i typu wiadomości.
 */
export const attachmentEntryKind = (entry: ChatAttachmentEntry, messageType?: string): ChatAttachmentKind =>
  entry.meta
    ? classifyAttachmentKind('', entry.mime)
    : classifyAttachmentKind(entry.file, entry.mime, messageType)

/** Wiadomość ma zaszyfrowane załączniki, ale na tym urządzeniu brak klucza (koperta nieodszyfrowana). */
export const hasLockedAttachments = (msg: ChatMessage): boolean =>
  !msg.encryptedFiles?.length && (msg.attachments || []).some((name) => ENCRYPTED_STORED_RE.test(name))

/**
 * ADR-0063 pkt 2: wyszukiwanie wyłącznie po odszyfrowanych wiadomościach w pamięci
 * (serwer widzi tylko szyfrogram). Bez diakrytyków, najnowsze pierwsze, bez nagrobków.
 */
export function searchMessages(messages: ChatMessage[], query: string): ChatMessage[] {
  const q = normalizeSearchText(query.trim())
  if (q.length < 2) return []
  return messages
    .filter((m) => !m.deletedAt && m.body && normalizeSearchText(m.body).includes(q))
    .sort((a, b) => (b.created || '').localeCompare(a.created || ''))
}
