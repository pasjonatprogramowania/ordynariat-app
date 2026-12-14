/**
 * Pomocniki kolejności wizualnej dla panelu organizatora (#500).
 *
 * Jedno źródło prawdy: kolejność widoczna na liście jest zapisywana jako kolejne
 * wartości `sortOrder` (`0, 1, 2, ...`) z zachowaniem `expectedUpdatedAt`.
 */

export interface OrderedRecord {
  id: string
  sortOrder?: number
  updatedAt?: string
}

/** Zwraca nową tablicę z elementem `id` przeniesionym na pozycję `toIndex`. */
export const moveItem = <T extends { id: string }>(list: readonly T[], id: string, toIndex: number): T[] => {
  const from = list.findIndex((item) => item.id === id)
  if (from < 0 || list.length < 2) return [...list]
  const clamped = Math.max(0, Math.min(toIndex, list.length - 1))
  if (from === clamped) return [...list]
  const next = [...list]
  const [moved] = next.splice(from, 1)
  if (!moved) return [...list]
  next.splice(clamped, 0, moved)
  return next
}

/** Następny numer `sortOrder` dla nowo dodawanego elementu (trafiającego na koniec listy). */
export const nextSortOrder = (items: ReadonlyArray<{ sortOrder?: number }>): number => {
  let max = -1
  for (const item of items) {
    if (typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder) && item.sortOrder > max) {
      max = item.sortOrder
    }
  }
  return max + 1
}

/** Sortuje rosnąco po `sortOrder` (brak wartości na końcu), z jawnym tie-breakerem. */
export const sortByOrder = <T extends { sortOrder?: number }>(
  items: readonly T[],
  tieBreak: (a: T, b: T) => number,
): T[] =>
  [...items].sort(
    (a, b) =>
      (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) || tieBreak(a, b),
  )

const hasFiniteSortOrder = (
  record: OrderedRecord | undefined,
): record is OrderedRecord & { sortOrder: number } =>
  typeof record?.sortOrder === 'number' && Number.isFinite(record.sortOrder)

/**
 * Sprawdza, czy zmieniony przedział `[first..last]` ma ściśle rosnące, istniejące sloty `sortOrder`
 * oddzielone od sąsiednich pozycji (np. prefix `-100, -99, -10` przed resztą z `0`).
 */
const canReuseExistingSlots = (prev: readonly OrderedRecord[], first: number, last: number): boolean => {
  for (let i = first; i <= last; i += 1) {
    const current = prev[i]
    if (!hasFiniteSortOrder(current)) return false
    if (i > first) {
      const previous = prev[i - 1]
      if (!hasFiniteSortOrder(previous) || current.sortOrder <= previous.sortOrder) return false
    }
  }
  const firstItem = prev[first]
  const lastItem = prev[last]
  if (!hasFiniteSortOrder(firstItem) || !hasFiniteSortOrder(lastItem)) return false
  if (first > 0) {
    const before = prev[first - 1]
    if (!hasFiniteSortOrder(before) || firstItem.sortOrder <= before.sortOrder) return false
  }
  if (last + 1 < prev.length) {
    const after = prev[last + 1]
    if (!hasFiniteSortOrder(after) || lastItem.sortOrder >= after.sortOrder) return false
  }
  return true
}

/**
 * Zapisuje kolejność dla listy `next`: jeśli zmienione okno ma ściśle rosnące istniejące sloty `sortOrder`
 * oddzielone od sąsiadów, zamienia tylko wartości w tym oknie (bez zbędnych PATCH-y na setkach rekordów).
 * W przeciwnym razie zapisuje spójne `0..N-1` z pominięciem już zgodnych pozycji. Zatrzymuje się na pierwszym błędzie.
 */
export const persistSortOrder = async <T extends OrderedRecord>(
  prev: readonly T[],
  next: readonly T[],
  update: (id: string, sortOrder: number, expectedUpdatedAt?: string) => Promise<{ ok: boolean }>,
): Promise<{ ok: boolean; updatedCount: number }> => {
  let first = -1
  let last = -1
  for (let i = 0; i < next.length; i += 1) {
    if (prev[i]?.id !== next[i]?.id) {
      if (first === -1) first = i
      last = i
    }
  }
  if (first === -1) return { ok: true, updatedCount: 0 }

  let updatedCount = 0
  if (canReuseExistingSlots(prev, first, last)) {
    for (let position = first; position <= last; position += 1) {
      const target = prev[position]?.sortOrder
      const item = next[position]
      if (!item || typeof target !== 'number') continue
      if (prev[position]?.id === item.id && item.sortOrder === target) continue
      const result = await update(item.id, target, item.updatedAt)
      if (!result.ok) return { ok: false, updatedCount }
      updatedCount += 1
    }
    return { ok: true, updatedCount }
  }

  for (let position = 0; position < next.length; position += 1) {
    const item = next[position]
    if (!item) continue
    if (prev[position]?.id === item.id && item.sortOrder === position) continue
    const result = await update(item.id, position, item.updatedAt)
    if (!result.ok) return { ok: false, updatedCount }
    updatedCount += 1
  }
  return { ok: true, updatedCount }
}
