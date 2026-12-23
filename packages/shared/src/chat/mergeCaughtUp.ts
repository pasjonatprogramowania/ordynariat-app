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

/**
 * Łączy pobrane strony z bieżącą listą:
 * - wiadomości serwera rosnąco po `created`, potem `id`;
 * - kopie lokalne zostają na końcu, w swojej kolejności, chyba że serwer potwierdził tę samą treść;
 * - pobrany wiersz nie nadpisuje wiadomości zmienionej przez realtime po starcie dociągu;
 * - nagrobek zostaje nagrobkiem;
 * - gdy nic się nie zmieniło, zwraca TĘ SAMĄ tablicę (wywołujący nie podmienia stanu).
 */
export function mergeCaughtUp<T extends MergeCaughtUpMessage>({
  current,
  fetched,
  isLocalCopy,
  changedDuringCatchUp,
}: MergeCaughtUpInput<T>): T[] {
  const currentById = new Map(current.map((m) => [m.id, m]))
  const fetchedIds = new Set(fetched.map((m) => m.id))
  const server = new Map<string, T>()
  for (const m of current) if (!isLocalCopy(m)) server.set(m.id, m)
  const copies = current.filter(isLocalCopy)
  // Jedna kopia lokalna znika najwyżej raz - dwie wysyłki tej samej treści zostają rozdzielone.
  const consumedLocals = new Set<string>()
  for (const f of fetched) {
    const cur = currentById.get(f.id)
    if (changedDuringCatchUp.has(f.id)) continue
    if (cur && sameRecord(cur, f)) continue
    // Nagrobek zostaje: strona bez `deletedAt` nie wskrzesza usuniętej wiadomości.
    if (cur?.deletedAt && !f.deletedAt) continue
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
