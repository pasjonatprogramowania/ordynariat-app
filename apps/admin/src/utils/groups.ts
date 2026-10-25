/** Logika grup (E3-07) - paleta kolorów i partie zapisu. */
import { GROUP_COLORS } from '@ordynariat/shared'

/** Kolor spoza palety jest odrzucany - chroni kontrast i identyfikację. */
export const isValidGroupColor = (color: string | undefined | null): boolean =>
  Boolean(color && (GROUP_COLORS as readonly string[]).includes(color))

/** Dzieli identyfikatory na partie (SQLite ma jednego zapisującego, ADR-0002). */
export const batchIds = <T>(ids: readonly T[], size = 50): T[][] => {
  const batches: T[][] = []
  for (let index = 0; index < ids.length; index += size) {
    batches.push(ids.slice(index, index + size))
  }
  return batches
}
