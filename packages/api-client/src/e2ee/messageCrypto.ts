/**
 * Odszyfrowanie list wiadomości dla magazynów (web/admin) — ADR-0060.
 * Bez Vue: czysta transformacja `ChatMessage[]`. Brak klucza zostawia `body` puste,
 * a UI rozpoznaje to po `ciphertext && !body` (komunikat „Brak klucza na tym urządzeniu").
 */
import type { ChatMessage } from '@ordynariat/shared'
import type { ChatE2ee } from './chatE2ee.js'

const PREVIEW_MAX = 120

export const decryptMessages = async <T extends ChatMessage>(
  e2ee: Pick<ChatE2ee, 'decrypt'> | null,
  room: string,
  msgs: T[],
): Promise<T[]> => {
  const out: T[] = []
  for (const m of msgs) {
    if (e2ee && m.ciphertext && (m.keyVersion ?? 0) >= 1 && !m.body) {
      try {
        out.push({ ...m, body: await e2ee.decrypt(room, m) })
        continue
      } catch {
        // brak klucza / uszkodzony szyfrogram: body zostaje puste
      }
    }
    out.push(m)
  }
  // Serwer nie zna treści rodzica, więc podgląd cytatu uzupełniamy lokalnie.
  const bodyById = new Map(out.map((m) => [m.id, m.body]))
  return out.map((m) => {
    if (!m.replyTo || m.replyPreview) return m
    const parent = bodyById.get(m.replyTo)
    return parent ? { ...m, replyPreview: parent.slice(0, PREVIEW_MAX) } : m
  })
}

/**
 * Do cache IndexedDB trafia szyfrogram, nie jawny tekst (ADR-0060 pkt 11). `replyPreview` może być
 * policzony lokalnie z odszyfrowanego rodzica (`decryptMessages`) także dla wiadomości bez szyfrogramu
 * (np. załącznik bez podpisu), więc nie zapisujemy go nigdy — `decryptMessages` odtwarza go po odczycie.
 */
export const toCacheForm = <T extends ChatMessage>(m: T): T => {
  if (!m.ciphertext && !m.replyTo) return m
  return { ...m, body: m.ciphertext ? '' : m.body, replyPreview: undefined }
}
