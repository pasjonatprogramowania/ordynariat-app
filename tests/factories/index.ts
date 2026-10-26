/**
 * Fabryki danych testowych (T-03) — jedno miejsce w repo.
 *
 * Fabryki zwracają modele domenowe z `@ordynariat/shared` (camelCase).
 * Dane są fikcyjne: domena `example.com`, nazwiska oczywiście przykładowe
 * (ADR-0010 pkt 1, AGENTS.md §5). Zero nowych zależności.
 */
export * from './pilgrimage.js'
export * from './participant.js'
export * from './content.js'
export * from './user.js'

/** Deterministyczny generator liczb (mulberry32) — te same dane przy tym samym ziarnie. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state |= 0
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let seq = 0
let randomFn = mulberry32(0)

/** Resetuje licznik i ustawia ziarno — wywoływać w `beforeEach`. */
export function seed(n: number): void {
  seq = 0
  randomFn = mulberry32(n)
}

/** Zeruje licznik i ziarno (np. między plikami testowymi). */
export function resetFactories(): void {
  seq = 0
  randomFn = mulberry32(0)
}

/** Kolejny numer sekwencji — zapewnia unikalność e-maili i slugów. */
export function nextSeq(): number {
  seq += 1
  return seq
}

/** Losowość deterministyczna — sterowana przez `seed()`. */
export function random(): number {
  return randomFn()
}

export function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(randomFn() * items.length)]
  if (item === undefined) throw new Error('pick: pusta lista')
  return item
}

/**
 * Generator fabryk: `defaults(seq)` buduje obiekt, każde wywołanie
 * zwiększa licznik, `overrides` nadpisują wybrane pola.
 */
export function createFactory<T>(defaults: (seq: number) => T): (overrides?: Partial<T>) => T {
  return (overrides?: Partial<T>): T => ({ ...defaults(nextSeq()), ...overrides })
}
