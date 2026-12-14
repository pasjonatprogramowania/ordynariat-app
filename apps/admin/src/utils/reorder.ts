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

/**
 * Zapisuje spójne wartości `sortOrder` (0..N-1) dla listy `next`, pomijając elementy,
 * których pozycja i numer są już zgodne z `prev`. Zatrzymuje się na pierwszym błędzie.
 */
export const persistSortOrder = async <T extends OrderedRecord>(
  prev: readonly T[],
  next: readonly T[],
  update: (id: string, sortOrder: number, expectedUpdatedAt?: string) => Promise<{ ok: boolean }>,
): Promise<{ ok: boolean; updatedCount: number }> => {
  let updatedCount = 0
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
