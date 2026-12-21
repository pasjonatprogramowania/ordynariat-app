/**
 * Wspólny setup Vitest dla projektów z DOM (web, admin, api-client).
 *
 * - Atrapa `window.matchMedia` (m.in. dla komponentów Quasara).
 * - Atrapa `IntersectionObserver` i `visualViewport`, gdy brak.
 * - `enableAutoUnmount(afterEach)`: odmontowuje wszystkie wrappery `mount`
 *   po każdym teście. Quasar planuje timery przejść popupów (`finishTransition`),
 *   które kasuje dopiero odmontowanie; bez tego timer przeżywa teardown happy-dom
 *   i rzuca `ReferenceError: document is not defined` (#528).
 * - `resetBrowserState()`: czyści localStorage, sessionStorage, indexedDB
 *   i ciasteczka; wywoływana w `beforeEach`, żeby testy były izolowane.
 *
 * Bez `globals: true` — testy importują API jawnie z `vitest`.
 */
import { enableAutoUnmount } from '@vue/test-utils'
import { MotionGlobalConfig } from 'motion-utils'
import { afterEach, beforeEach } from 'vitest'

// Motion (ADR-0113) w testach jednostkowych nie animuje: happy-dom nie odtwarza WAAPI
// wiernie (anulowane animacje odrzucają AbortError albo kończą się TypeError w finiszu),
// a testy sprawdzają stan końcowy, nie ruch. Wartości docelowe ustawiane są od razu.
MotionGlobalConfig.skipAnimations = true

/** Minimalny kształt wpisu bazy zwracany przez `indexedDB.databases()`. */
interface DatabaseInfoLike {
  name?: string
}

/** Podzbiór `MediaQueryList` używany przez komponenty (testy sprawdzają obecność metod). */
interface MatchMediaResult {
  matches: boolean
  media: string
  onchange: null
  addListener: () => void
  removeListener: () => void
  addEventListener: () => void
  removeEventListener: () => void
  dispatchEvent: () => boolean
}

/** Atrapa `window.matchMedia`: zawsze `matches: false`. */
function matchMediaStub(query: string): MatchMediaResult {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }
}

/** Minimalna atrapa `IntersectionObserver` (obserwacja nigdy nie raportuje przecięć). */
class IntersectionObserverStub {
  observe(): void {
    /* celowo puste */
  }
  unobserve(): void {
    /* celowo puste */
  }
  disconnect(): void {
    /* celowo puste */
  }
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

/** Minimalna atrapa `visualViewport` (wymiary okna + puste słuchacze). */
function visualViewportStub(): unknown {
  return {
    width: 1280,
    height: 800,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }
}

function ensureBrowserStubs(): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as Record<string, unknown>
  // Zawsze nadpisujemy: happy-dom ma własne matchMedia bez pełnego API,
  // a komponenty (Quasar) oczekują metod addEventListener/removeEventListener.
  Object.defineProperty(window, 'matchMedia', {
    value: matchMediaStub,
    writable: true,
    configurable: true,
  })
  if (typeof w['IntersectionObserver'] === 'undefined') {
    Object.defineProperty(window, 'IntersectionObserver', {
      value: IntersectionObserverStub,
      writable: true,
      configurable: true,
    })
  }
  if (typeof w['visualViewport'] === 'undefined') {
    Object.defineProperty(window, 'visualViewport', {
      value: visualViewportStub(),
      writable: true,
      configurable: true,
    })
  }
}

function clearCookies(): void {
  if (typeof document === 'undefined') return
  const raw = document.cookie
  if (!raw) return
  for (const part of raw.split(';')) {
    const name = part.split('=')[0]?.trim()
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
  }
}

async function clearIndexedDB(): Promise<void> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return
  let infos: DatabaseInfoLike[]
  try {
    infos = await indexedDB.databases()
  } catch {
    return
  }
  await Promise.all(
    (infos ?? [])
      .map((info) => info?.name)
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
      .map(
        (name) =>
          new Promise<void>((resolve) => {
            try {
              const request = indexedDB.deleteDatabase(name)
              request.onsuccess = () => resolve()
              request.onerror = () => resolve()
              request.onblocked = () => resolve()
            } catch {
              resolve()
            }
          }),
      ),
  )
}

/**
 * Czyści stan przeglądarki między testami: localStorage, sessionStorage,
 * wszystkie bazy indexedDB oraz ciasteczka. Bezpieczna w środowisku node
 * (brakujące API są pomijane).
 */
export async function resetBrowserState(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.clear()
  } catch {
    /* ignore */
  }
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear()
  } catch {
    /* ignore */
  }
  clearCookies()
  await clearIndexedDB()
}

ensureBrowserStubs()

enableAutoUnmount(afterEach)

beforeEach(async () => {
  await resetBrowserState()
})
