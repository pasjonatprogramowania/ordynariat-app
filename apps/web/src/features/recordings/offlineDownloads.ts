// Pobieranie nagrań do trybu offline (ADR-0069): pliki audio trzymamy w Cache API,
// dzięki czemu działają bez sieci i bez dodatkowych zależności.
// Cache, fetch i storage są wstrzykiwane przez `deps`, żeby dało się je podmienić w testach.

/** Nazwa cache'u z plikami audio nagrań. */
export const RECORDINGS_CACHE = 'recordings-audio'

/** Błąd pobierania nagrania (np. odpowiedź HTTP inna niż 200). */
export class DownloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DownloadError'
  }
}

/** Zależności wstrzykiwane; domyślnie korzystamy z API przeglądarki. */
export interface RecordingsDeps {
  cacheStorage?: CacheStorage
  fetchImpl?: typeof fetch
  storage?: StorageManager
}

/** Opcje pobierania nagrania. */
export interface DownloadOptions {
  onProgress?: (ratio: number) => void
  signal?: AbortSignal
}

async function openRecordingsCache(deps?: RecordingsDeps): Promise<Cache> {
  const cacheStorage = deps?.cacheStorage ?? globalThis.caches
  return cacheStorage.open(RECORDINGS_CACHE)
}

function getFetch(deps?: RecordingsDeps): typeof fetch {
  const fetchImpl = deps?.fetchImpl ?? globalThis.fetch
  if (!fetchImpl) {
    throw new DownloadError('brak implementacji fetch')
  }
  return fetchImpl
}

function getStorage(deps?: RecordingsDeps): StorageManager | undefined {
  return deps?.storage ?? globalThis.navigator?.storage
}

/** Sprawdza, czy nagranie jest już zapisane w cache'u offline. */
export async function isAvailableOffline(url: string, deps?: RecordingsDeps): Promise<boolean> {
  const cache = await openRecordingsCache(deps)
  return Boolean(await cache.match(url))
}

/**
 * Pobiera nagranie i zapisuje je w cache'u offline.
 * Postęp czytamy ze strumienia; fragmenty składamy w `Blob` przed `cache.put()`,
 * więc plik (do 100 MB) musi zmieścić się w pamięci strony.
 * Przy błędzie HTTP lub przerwaniu nic nie trafia do cache'u.
 */
export async function downloadRecording(
  url: string,
  options: DownloadOptions = {},
  deps?: RecordingsDeps,
): Promise<void> {
  const { onProgress, signal } = options
  const response = await getFetch(deps)(url, { signal, cache: 'no-store' })

  if (!response.ok) {
    throw new DownloadError('pobranie nieudane: ' + response.status)
  }

  const body = response.body
  if (!body) {
    throw new DownloadError('pobranie nieudane: brak treści odpowiedzi')
  }

  const total = Number(response.headers.get('content-length')) || 0
  const reader = body.getReader()
  const chunks: BlobPart[] = []
  let received = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    if (onProgress) {
      // Nagłówek content-length bywa zaniżony — ogranicz wynik do 1.
      onProgress(Math.min(1, total > 0 ? received / total : received / (received + 1)))
    }
  }

  if (signal?.aborted) {
    throw new DOMException('przerwano', 'AbortError')
  }

  const blob = new Blob(chunks, { type: response.headers.get('content-type') ?? 'audio/mp4' })
  const cache = await openRecordingsCache(deps)
  // Odtwarzacz używa `crossorigin`, a API może stać na innym originie: bez nagłówków
  // CORS z odpowiedzi sieciowej przeglądarka zablokuje plik z cache.
  const headers = new Headers({
    'content-type': blob.type,
    'content-length': String(blob.size),
  })
  for (const name of [
    'access-control-allow-origin',
    'access-control-expose-headers',
    'accept-ranges',
    'etag',
    'last-modified',
  ]) {
    const value = response.headers.get(name)
    if (value) headers.set(name, value)
  }
  await cache.put(url, new Response(blob, { status: 200, headers }))

  onProgress?.(1)
}

/** Usuwa nagranie z cache'u; zwraca `true`, jeśli wpis istniał. */
export async function removeRecording(url: string, deps?: RecordingsDeps): Promise<boolean> {
  const cache = await openRecordingsCache(deps)
  return cache.delete(url)
}

/**
 * Sprawdza, czy w magazynie zmieści się plik danego rozmiaru z zapasem 10%.
 * Brak szacunku lub limitu traktujemy jako zgodę — nieznane nie jest odmową.
 */
export async function ensureRoomFor(sizeBytes: number, deps?: RecordingsDeps): Promise<boolean> {
  const estimate = await getStorage(deps)?.estimate?.()
  const quota = estimate?.quota
  if (!estimate || quota === undefined) return true
  const room = quota - (estimate.usage ?? 0)
  return room >= sizeBytes * 1.1
}

/** Prosi przeglądarkę o trwałe przechowywanie danych; `false`, gdy API nie ma. */
export async function requestPersistence(deps?: RecordingsDeps): Promise<boolean> {
  const storage = getStorage(deps)
  if (typeof storage?.persist !== 'function') return false
  return Boolean(await storage.persist())
}

/** Suma rozmiarów nagrań w cache `recordings-audio` (z nagłówków content-length). */
export async function recordingsUsage(deps?: RecordingsDeps): Promise<number> {
  const cache = await openRecordingsCache(deps)
  let total = 0
  for (const request of await cache.keys()) {
    const response = await cache.match(request)
    const length = Number(response?.headers.get('content-length'))
    if (Number.isFinite(length) && length > 0) total += length
  }
  return total
}
