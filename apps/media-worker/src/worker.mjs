// Proces roboczy konwersji nagrań (ADR-0069). Zero zależności npm: fetch i FormData
// z wbudowanego Node, konwersja przez convert.mjs.
//
// Jedna instancja. Przy starcie `recoverStuck` cofa nagrania zostawione w `processing`
// (restart w trakcie konwersji) do `pending`; potem `runOnce` przetwarza `pending`.
import { createWriteStream, openAsBlob } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { convertToAac, ConversionError } from './convert.mjs'

const ERROR_LIMIT = 500
const GENERIC_ERROR = 'nieoczekiwany błąd konwersji'
// Timeouty: API odpowiada szybko, plik oryginału może mieć 200 MB.
const REQUEST_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000

/**
 * Czy błąd klienta oznacza odrzucone poświadczenie (PocketBase: 401/403).
 * Token konta wygasa, więc długo działający worker musi się zalogować ponownie
 * (wzorzec `push-worker`).
 * @param {unknown} error
 */
export const isAuthError = (error) => /→ (401|403)$/.test(String(error?.message ?? ''))

/**
 * Klient REST PocketBase dla konta technicznego workera. Trzyma token w pamięci procesu.
 * @param {{ baseUrl: string, workerCollection?: string }} options
 */
export function createPbClient({ baseUrl, workerCollection = 'media_worker' }) {
  const base = baseUrl.replace(/\/$/, '')
  let token = ''

  /**
   * @param {string} method
   * @param {string} path
   * @param {{ json?: unknown, form?: FormData, auth?: boolean }} [options]
   */
  async function request(method, path, { json, form, auth = true } = {}) {
    // PocketBase potrafi zamknąć połączenie po multipart PATCH (upload audio);
    // undici wtedy wielokrotnie ponawia martwe keep-alive i każdy cykl kończy się
    // `fetch failed`. Nowe gniazdo na żądanie eliminuje zatrutą pulę.
    const headers = { Connection: 'close' }
    if (auth && token) headers.Authorization = token
    let body
    if (form) {
      body = form
    } else if (json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(json)
    }
    // Twardy deadline również na odczyt ciała: zdarzało się, że `fetch` zwracał
    // nagłówki, a strumień nigdy się nie kończył i pętla wisiała bez logu.
    let res
    try {
      res = await withTimeout(
        fetch(`${base}${path}`, {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
        REQUEST_TIMEOUT_MS + 5_000,
      )
    } catch (error) {
      throw error?.code === 'cycle_timeout' ? new Error(`GET ${path} → przekroczono czas połączenia`) : error
    }
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`)
    return res.status === 204 ? null : withTimeout(res.json(), REQUEST_TIMEOUT_MS)
  }

  return {
    /**
     * Logowanie kontem workera.
     * @param {string} identity E-mail konta technicznego.
     * @param {string} password Hasło z env (nigdy nie trafia do logów).
     */
    async login(identity, password) {
      const data = await request('POST', `/api/collections/${workerCollection}/auth-with-password`, {
        json: { identity, password },
        auth: false,
      })
      token = data.token
    },

    /**
     * Weryfikuje i odświeża token konta workera. PocketBase dla kolekcji z niepustą
     * `listRule` zwraca 200 z pustą listą zamiast 401 dla unieważnionego tokenu,
     * więc okresowe `auth-refresh` jawnie wykrywa rotację/wygaśnięcie sesji.
     */
    async refreshAuth() {
      const data = await request('POST', `/api/collections/${workerCollection}/auth-refresh`)
      token = data.token
    },

    /**
     * Nagrania o danym statusie (rekordy, które worker widzi).
     * @param {string} status
     */
    async listByStatus(status) {
      const filter = encodeURIComponent(`status = "${status}"`)
      const data = await request(
        'GET',
        `/api/collections/recordings/records?perPage=50&sort=created&filter=${filter}`,
      )
      return data.items
    },

    /**
     * Aktualizacja nagrania: obiekt JSON albo FormData (z plikiem audio).
     * @param {string} id
     * @param {Record<string, unknown> | FormData} data
     */
    async patchRecording(id, data) {
      const path = `/api/collections/recordings/records/${id}`
      return data instanceof FormData
        ? request('PATCH', path, { form: data })
        : request('PATCH', path, { json: data })
    },

    /**
     * Oryginał nagrania (rekord `recording_sources`) albo null.
     * @param {string} recordingId
     */
    async findSource(recordingId) {
      const filter = encodeURIComponent(`recording = "${recordingId}"`)
      const data = await request(
        'GET',
        `/api/collections/recording_sources/records?perPage=1&filter=${filter}`,
      )
      return data.items[0] ?? null
    },

    /**
     * Pobiera oryginał chroniony tokenem plików do pliku lokalnego.
     * @param {{ id: string, file: string }} source
     * @param {string} destination
     */
    async downloadSource(source, destination) {
      const fileToken = (await request('POST', '/api/files/token')).token
      const url = `${base}/api/files/recording_sources/${source.id}/${encodeURIComponent(source.file)}?token=${encodeURIComponent(fileToken)}`
      const res = await withTimeout(
        fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }),
        DOWNLOAD_TIMEOUT_MS,
      )
      // Strumień zamiast `arrayBuffer`: oryginał może mieć 200 MB, a kontener ma 512 MB.
      if (!res.ok || !res.body) throw new Error(`pobranie oryginału → ${res.status}`)
      await withTimeout(
        pipeline(Readable.fromWeb(res.body), createWriteStream(destination)),
        DOWNLOAD_TIMEOUT_MS,
      )
    },
  }
}

/**
 * Przetwarza jedno nagranie: processing → pobranie → konwersja → ready, albo failed z komunikatem.
 * @param {ReturnType<typeof createPbClient>} client
 * @param {{ id: string }} recording
 * @param {{ workDir: string, convert?: typeof convertToAac }} options
 * @returns {Promise<'ready' | 'failed'>}
 */
export async function processRecording(client, recording, { workDir, convert = convertToAac }) {
  await client.patchRecording(recording.id, { status: 'processing', error: '' })
  const dir = join(workDir, recording.id)
  await mkdir(dir, { recursive: true })
  try {
    const source = await client.findSource(recording.id)
    if (!source) throw new ConversionError('brak pliku źródłowego')
    const input = join(dir, `source${extname(source.file) || '.bin'}`)
    const output = join(dir, 'audio.m4a')
    await client.downloadSource(source, input)
    const result = await convert(input, output)

    const form = new FormData()
    // `openAsBlob` jest oparty o plik: nie wczytuje wyniku (do 100 MB) do pamięci.
    const audio = await openAsBlob(output, { type: 'audio/mp4' })
    form.append('audio', audio, `${recording.id}.m4a`)
    form.append('status', 'ready')
    form.append('error', '')
    form.append('duration_s', String(result.durationS))
    form.append('size_bytes', String(result.sizeBytes))
    await client.patchRecording(recording.id, form)
    return 'ready'
  } catch (error) {
    // 401/403: nie oznaczaj jako failed - pętla zaloguje się ponownie i cofnie processing.
    if (isAuthError(error)) throw error
    // Komunikat dla administracji: bez ścieżek katalogu roboczego serwera.
    const raw = error instanceof ConversionError ? error.message.split(dir).join('plik') : GENERIC_ERROR
    await client.patchRecording(recording.id, { status: 'failed', error: raw.slice(0, ERROR_LIMIT) })
    return 'failed'
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Odrzuca po `ms`, gdy obietnica nie zdąży (zawieszony strumień/ffmpeg nie może
 * zablokować pętli na zawsze). Oryginalna obietnica kończy się w tle.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(`cykl przekroczył ${Math.round(ms / 1000)} s`)
      error.code = 'cycle_timeout'
      reject(error)
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * Jeden przebieg: wszystkie nagrania `pending` (do limitu) po kolei.
 * @param {ReturnType<typeof createPbClient>} client
 * @param {{ workDir?: string, convert?: typeof convertToAac, limit?: number }} [options]
 * @returns {Promise<{ processed: number, failed: number }>}
 */
export async function runOnce(
  client,
  { workDir = join(tmpdir(), 'ordynariat-media-worker'), convert, limit = 20 } = {},
) {
  await mkdir(workDir, { recursive: true })
  const pending = (await client.listByStatus('pending')).slice(0, limit)
  const summary = { processed: 0, failed: 0 }
  for (const recording of pending) {
    try {
      const outcome = await processRecording(client, recording, { workDir, convert })
      if (outcome === 'ready') summary.processed += 1
      else summary.failed += 1
    } catch (error) {
      // Błąd poświadczeń musi dotrzeć do pętli, żeby ponowić logowanie.
      if (isAuthError(error)) throw error
      // Błąd zapisu statusu (sieć): nagranie zostaje w `processing` i wróci po restarcie.
      summary.failed += 1
    }
  }
  return summary
}

/**
 * Cofa nagrania zawieszone w `processing` do `pending` (restart w trakcie konwersji).
 * Działa poprawnie tylko przy jednej instancji workera.
 * @param {ReturnType<typeof createPbClient>} client
 * @returns {Promise<number>} Liczba cofniętych nagrań.
 */
export async function recoverStuck(client) {
  const stuck = await client.listByStatus('processing')
  for (const recording of stuck) {
    await client.patchRecording(recording.id, { status: 'pending' })
  }
  return stuck.length
}
