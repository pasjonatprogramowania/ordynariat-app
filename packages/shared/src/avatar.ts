/**
 * Deterministyczny awatar z `uid` (issue #370). Czysta funkcja: bez Vue, bez sieci, bez `crypto.subtle`.
 *
 * Ten sam `uid` daje ten sam SVG na każdym urządzeniu, także offline. Zmiana hasza zmieni
 * awatary wszystkich użytkowników, więc test „stabilności” w `avatar.test.ts` pilnuje wyniku.
 */

/** Tło kafelka: token `surface` z docs/reference/design-ordynariat-portal.md. Stałe w obu motywach, więc kontrast kształtu jest stały. */
export const AVATAR_TILE = '#D9D8D2'

/**
 * Kolory kształtu: tokeny marki (primary, secondary, accent). Celowo bez zielonego, czerwonego
 * i bursztynu: w docs/reference/design-ordynariat-portal.md te kolory znaczą stan, nie dekorację.
 * Hex, bo `<img>` nie czyta zmiennych CSS strony.
 */
export const AVATAR_PALETTE = ['#34474D', '#1A1A00', '#516169'] as const

const GRID = 5
const FREE_COLUMNS = 3
const VIEW = GRID + 2 // jednostkowy margines wokół siatki

/** FNV-1a z finalizerem murmur3: czyste liczby całkowite (`Math.imul`), wynik identyczny wszędzie. */
const hashUid = (uid: string): number => {
  let h = 0x811c9dc5
  for (let i = 0; i < uid.length; i++) {
    h ^= uid.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * Zwraca SVG awatara. Bity 0–14 wyznaczają 3 wolne kolumny siatki 5×5 (reszta jest lustrem),
 * bity 15+ wybierają kolor. Wynik zawiera wyłącznie liczby i stałe kolory.
 */
export function avatarSvg(uid: string): string {
  const h = hashUid(uid)
  const fill = AVATAR_PALETTE[(h >>> 15) % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0]
  let cells = ''

  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < FREE_COLUMNS; col++) {
      if (((h >>> (row * FREE_COLUMNS + col)) & 1) === 0) continue
      const mirror = GRID - 1 - col
      cells += `<rect x="${col + 1}" y="${row + 1}" width="1" height="1"/>`
      if (mirror !== col) cells += `<rect x="${mirror + 1}" y="${row + 1}" width="1" height="1"/>`
    }
  }

  // Pusty wzór zlałby się z tłem karty: deterministycznie dodaj środek siatki.
  if (cells === '') cells = '<rect x="3" y="3" width="1" height="1"/>'

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" shape-rendering="crispEdges">` +
    `<rect width="${VIEW}" height="${VIEW}" fill="${AVATAR_TILE}"/>` +
    `<g fill="${fill}">${cells}</g></svg>`
  )
}

/** Data URI do `<img src>`. Bez `v-html` i bez zewnętrznego URL-a. */
export function avatarDataUri(uid: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(avatarSvg(uid))}`
}

/**
 * Pamięć podręczna `uid → dataUri`: generator wołany dokładnie raz dla danego `uid`
 * (ważne, bo komponent renderuje się wielokrotnie, np. awatar autora przy każdej wiadomości).
 */
export function createAvatarCache(
  generate: (uid: string) => string = avatarDataUri,
): (uid: string) => string {
  const cache = new Map<string, string>()
  return (uid) => {
    const hit = cache.get(uid)
    if (hit !== undefined) return hit
    const uri = generate(uid)
    cache.set(uid, uri)
    return uri
  }
}

/** Wspólna pamięć podręczna dla komponentów. */
export const getAvatarDataUri = createAvatarCache()
