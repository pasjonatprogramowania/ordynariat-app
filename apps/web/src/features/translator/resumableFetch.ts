/**
 * Wznawianie przerwanego pliku modelu przez nagłówek `Range` (ADR-0072 pkt 7).
 *
 * Bajty pliku trafiają do osobnego cache segmentami (domyślnie 8 MB) już w trakcie
 * pobierania, razem z ETag — w pamięci jest najwyżej jeden niepełny segment. Po zerwaniu
 * następne żądanie prosi o resztę (`Range: bytes=N-`), a odpowiedź `206` z tym samym ETag
 * jest sklejana z zapisanych segmentów w pełny plik `200`, który Transformers.js zapisuje
 * jak zwykle. Bez ETag, przy innym ETag albo bez obsługi `Range` plik pobiera się od zera.
 */
import { isAllowedModelUrl } from '@ordynariat/shared'

/** Nazwa cache segmentów przerwanych plików modeli. */
export const PARTIAL_CACHE_NAME = 'model-partials-v1'

const ETAG_HEADER = 'x-partial-etag'
const LENGTH_HEADER = 'x-partial-length'
const OFFSET_HEADER = 'x-partial-offset'
const DEFAULT_SEGMENT_BYTES = 8 * 1024 * 1024

/** Podzbiór Cache API potrzebny do zapisu segmentów. */
export interface PartialStore {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
  delete(url: string): Promise<boolean>
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/**
 * Klucz segmentu; zaczyna się od adresu pliku, więc czyszczenie po id modelu go obejmuje.
 * Parametr zapytania, nie `#`: Cache API pomija fragment przy dopasowaniu adresów.
 */
const segmentKey = (url: string, index: number): string =>
  `${url}${url.includes('?') ? '&' : '?'}x-partial=${index}`

/** Liczy kolejne segmenty z tym samym ETag; nie wczytuje ich treści. */
async function inspectSegments(
  store: PartialStore,
  url: string,
): Promise<{ etag: string; count: number; bytes: number }> {
  let etag = ''
  let count = 0
  let bytes = 0
  for (;;) {
    const segment = await store.match(segmentKey(url, count))
    const segmentEtag = segment?.headers.get(ETAG_HEADER) ?? ''
    const length = Number(segment?.headers.get(LENGTH_HEADER))
    // Offset musi się zgadzać: stary segment po nieudanym czyszczeniu nie trafi w złe miejsce.
    const offset = Number(segment?.headers.get(OFFSET_HEADER))
    if (!segment || !segmentEtag || (count > 0 && segmentEtag !== etag) || !(length > 0) || offset !== bytes)
      break
    etag = segmentEtag
    bytes += length
    count += 1
  }
  return { etag, count, bytes }
}

/** Usuwa wszystkie segmenty pliku; błąd magazynu nie przerywa pobierania. */
async function clearSegments(store: PartialStore, url: string): Promise<void> {
  try {
    for (let index = 0; await store.delete(segmentKey(url, index)); index += 1) {
      // usuwamy kolejne segmenty, aż zabraknie następnego
    }
  } catch {
    // Zostawione segmenty i tak zostaną odrzucone przy innym ETag albo przez Przerwij.
  }
}

/** Zwraca `fetch`, który zapisuje segmenty przerwanych plików modeli i wznawia je. */
export function createResumableFetch(
  baseFetch: FetchFn,
  store: PartialStore,
  options: { segmentBytes?: number } = {},
): FetchFn {
  const segmentBytes = options.segmentBytes ?? DEFAULT_SEGMENT_BYTES
  return async (input, init) => {
    const url = requestUrl(input)
    if (!isAllowedModelUrl(url) || (init?.method && init.method !== 'GET')) return baseFetch(input, init)

    let partial = { etag: '', count: 0, bytes: 0 }
    try {
      partial = await inspectSegments(store, url)
    } catch {
      // Nieczytelny magazyn = brak kawałka; wznowienie jest tylko optymalizacją.
    }

    let response: Response
    let resumed = false
    if (partial.count > 0) {
      const headers = new Headers(init?.headers)
      headers.set('Range', `bytes=${partial.bytes}-`)
      response = await baseFetch(input, { ...init, headers })
      resumed = response.status === 206 && response.headers.get('etag') === partial.etag
      if (!resumed) {
        if (response.status === 206 || !response.ok) {
          // Plik na serwerze się zmienił albo serwer odrzucił zakres (np. 416): od zera.
          await response.body?.cancel()
          await clearSegments(store, url)
          response = await baseFetch(input, init)
        } else {
          await clearSegments(store, url)
        }
      }
    } else {
      response = await baseFetch(input, init)
    }
    if (!response.ok || !response.body) return response

    const etag = response.headers.get('etag') ?? ''
    let nextIndex = resumed ? partial.count : 0
    let savedBytes = resumed ? partial.bytes : 0
    let replayIndex = 0
    let pending: Uint8Array[] = []
    let pendingBytes = 0
    /** Po nieudanym zapisie segmentu kolejne dałyby dziurę w bajtach — przestajemy zapisywać. */
    let broken = false

    const flush = async (): Promise<void> => {
      if (!etag || broken || pendingBytes === 0) {
        pending = []
        pendingBytes = 0
        return
      }
      const blob = new Blob(pending as BlobPart[])
      const length = pendingBytes
      pending = []
      pendingBytes = 0
      await store.put(
        segmentKey(url, nextIndex),
        new Response(blob, {
          headers: {
            [ETAG_HEADER]: etag,
            [LENGTH_HEADER]: String(length),
            [OFFSET_HEADER]: String(savedBytes),
          },
        }),
      )
      nextIndex += 1
      savedBytes += length
    }
    const saveTail = async (): Promise<void> => {
      try {
        await flush()
      } catch {
        // Brak miejsca na kawałek: plik zacznie się od zera, a błąd sieci zostaje widoczny.
        broken = true
        await clearSegments(store, url)
      }
    }

    const reader = response.body.getReader()
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          // Najpierw zapisane segmenty, po jednym na odczyt — nie wszystkie naraz w pamięci.
          if (resumed && replayIndex < partial.count) {
            const segment = await store.match(segmentKey(url, replayIndex))
            if (!segment) throw new Error('Brak zapisanego fragmentu pliku modelu.')
            replayIndex += 1
            controller.enqueue(new Uint8Array(await segment.arrayBuffer()))
            return
          }
          const { done, value } = await reader.read()
          if (done) {
            pending = []
            await clearSegments(store, url)
            controller.close()
            return
          }
          pending.push(value)
          pendingBytes += value.byteLength
          if (pendingBytes >= segmentBytes) await saveTail()
          controller.enqueue(value)
        } catch (error) {
          await saveTail()
          await reader.cancel().catch(() => undefined)
          controller.error(error)
        }
      },
      async cancel(reason) {
        await saveTail()
        await reader.cancel(reason)
      },
    })

    const headers = new Headers(response.headers)
    const restLength = Number(response.headers.get('content-length'))
    if (resumed && Number.isFinite(restLength) && restLength > 0) {
      headers.set('content-length', String(partial.bytes + restLength))
    }
    headers.delete('content-range')
    return new Response(body, { status: 200, statusText: 'OK', headers })
  }
}
