/**
 * #715: scalanie strony dociągniętej po ponownym połączeniu z bieżącą listą pokoju.
 * Czysta funkcja: bez Vue, bez sieci - wspólna dla web i admin (ADR-0014 § 1).
 */

import { takePendingCopy } from './pendingCopy.js'

/** Minimum, którego scalanie potrzebuje od wiadomości: identyfikator, czas i nagrobek. */
export interface MergeCaughtUpMessage {
  id: string
  created?: string
  deletedAt?: string
  author?: string
  ciphertext?: string
  body?: string
  encryptedFiles?: unknown[]
}

export interface MergeCaughtUpInput<T extends MergeCaughtUpMessage> {
  /** Bieżąca lista pokoju (może zawierać kopie lokalne i zmiany z realtime). */
  current: T[]
  /** Pobrane wiadomości serwera, rosnąco. */
  fetched: T[]
  /** Kopia lokalna (wysyłana, w kolejce, nieudana) - zostaje na końcu listy. */
  isLocalCopy: (message: T) => boolean
  /** Identyfikatory zmienione przez realtime po starcie dociągu: pobrana strona ich nie nadpisze. */
  changedDuringCatchUp: ReadonlySet<string>
  /**
   * #757: które wiersze bieżącej listy zostają bez potwierdzenia na pobranej stronie.
   * Dociąg zostawia wszystkie (domyślnie); przeładowanie pokoju tylko zmienione przez realtime.
   */
  keepCurrent?: (message: T) => boolean
}

const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Porównanie płytkie z JSON-em dla tablic i obiektów: równa wiadomość nie podmienia referencji. */
const sameRecord = (a: object, b: object): boolean => {
  const left = new Map(Object.entries(a))
  const right = new Map(Object.entries(b))
  if (left.size !== right.size) return false
  for (const [key, value] of left) if (!sameValue(value, right.get(key))) return false
  return true
}

/** #757: wiersz zaszyfrowany, którego nie udało się odszyfrować przy przybyciu. */
const undecrypted = (m: MergeCaughtUpMessage): boolean =>
  Boolean(m.ciphertext) && !m.body && !m.encryptedFiles?.length

/**
 * Łączy pobrane strony z bieżącą listą:
 * - wiadomości serwera rosnąco po `created`, potem `id`;
 * - kopie lokalne zostają na końcu, w swojej kolejności, chyba że serwer potwierdził tę samą treść;
 * - pobrany wiersz nie nadpisuje wiadomości zmienionej przez realtime po starcie dociągu,
 *   chyba że wiersz live nie ma odczytanej treści, a strona ją ma;
 * - wiersz bez potwierdzenia na stronie zostaje tylko wtedy, gdy `keepCurrent` go wskaże;
 * - nagrobek zostaje nagrobkiem;
 * - gdy nic się nie zmieniło, zwraca TĘ SAMĄ tablicę (wywołujący nie podmienia stanu).
 */
export function mergeCaughtUp<T extends MergeCaughtUpMessage>({
  current,
  fetched,
  isLocalCopy,
  changedDuringCatchUp,
  keepCurrent,
}: MergeCaughtUpInput<T>): T[] {
  const keep = keepCurrent ?? (() => true)
  const currentById = new Map(current.map((m) => [m.id, m]))
  const fetchedIds = new Set(fetched.map((m) => m.id))
  const server = new Map<string, T>()
  for (const m of current) if (!isLocalCopy(m) && keep(m)) server.set(m.id, m)
  const copies = current.filter(isLocalCopy)
  // Jedna kopia lokalna znika najwyżej raz - dwie wysyłki tej samej treści zostają rozdzielone.
  const consumedLocals = new Set<string>()
  for (const f of fetched) {
    const cur = currentById.get(f.id)
    // #757: nieodszyfrowany wiersz live ustępuje czytelnej wersji ze strony.
    const yieldsToPage = cur !== undefined && undecrypted(cur) && !undecrypted(f)
    if (changedDuringCatchUp.has(f.id) && !yieldsToPage) continue
    // Ta sama wersja już na liście: nie podmieniamy referencji. Wiersz odrzucony przez
    // `keepCurrent` nie jest na liście wynikowej, więc strona musi go dodać z powrotem.
    if (cur && sameRecord(cur, f) && server.has(f.id)) continue
    // Nagrobek zostaje: strona bez `deletedAt` nie wskrzesza usuniętej wiadomości.
    // Także wtedy, gdy `keepCurrent` odrzucił go z listy wynikowej.
    if (cur?.deletedAt && !f.deletedAt) {
      server.set(f.id, cur)
      continue
    }
    server.set(f.id, f)
    // #755: tylko wiersz, którego nie było na liście, potwierdza kopię; znany już jej nie zużywa.
    if (!cur) takePendingCopy(copies, f, consumedLocals)
  }
  const ordered = [...server.values()].sort(
    (a, b) => String(a.created ?? '').localeCompare(String(b.created ?? '')) || a.id.localeCompare(b.id),
  )
  const locals = current.filter((m) => isLocalCopy(m) && !consumedLocals.has(m.id) && !fetchedIds.has(m.id))
  const result = [...ordered, ...locals]
  const unchanged = result.length === current.length && result.every((m, i) => m === current[i])
  return unchanged ? current : result
}
