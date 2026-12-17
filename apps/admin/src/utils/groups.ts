/** Logika grup (E3-07) - paleta kolorów i partie zapisu. */
import { GROUP_COLORS } from '@ordynariat/shared'

/** Kolor spoza palety jest odrzucany - chroni kontrast i identyfikację. */
export const isValidGroupColor = (color: string | undefined | null): boolean =>
  Boolean(color && (GROUP_COLORS as readonly string[]).includes(color))

/**
 * Kolejny wolny kolor z palety (kolor nadaje aplikacja, zmiana tylko w pickerze).
 * Gdy wszystkie są zajęte, rotacja od liczby użytych - paleta jest zamknięta.
 */
export const nextGroupColor = (used: readonly string[]): string => {
  const taken = new Set(used.map((color) => color.trim().toLowerCase()))
  const free = GROUP_COLORS.find((color) => !taken.has(color.toLowerCase()))
  return free ?? GROUP_COLORS[used.length % GROUP_COLORS.length] ?? GROUP_COLORS[0]
}

/** Dzieli identyfikatory na partie (SQLite ma jednego zapisującego, ADR-0002). */
export const batchIds = <T>(ids: readonly T[], size = 50): T[][] => {
  const batches: T[][] = []
  for (let index = 0; index < ids.length; index += size) {
    batches.push(ids.slice(index, index + size))
  }
  return batches
}
