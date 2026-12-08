/**
 * Wznawianie przerwanego pliku modelu przez nagłówek `Range` (ADR-0072 pkt 7).
 *
 * Gdy połączenie zerwie się w połowie (Zatrzymaj, brak sieci), pobrane bajty trafiają
 * do osobnego magazynu razem z ETag. Następne żądanie prosi o resztę (`Range: bytes=N-`)
 * i skleja odpowiedź w pełny plik `200`, więc Transformers.js zapisuje go jak zwykle.
 * Bez ETag albo przy innym ETag plik pobiera się od zera — nigdy nie sklejamy obcych bajtów.
 */
import { isAllowedModelUrl } from '@ordynariat/shared'

/** Nazwa cache częściowych plików modeli. */
export const PARTIAL_CACHE_NAME = 'model-partials-v1'

const ETAG_HEADER = 'x-partial-etag'

/** Podzbiór Cache API potrzebny do zapisu kawałków. */
export interface PartialStore {
  match(url: string): Promise<Response | undefined>
  put(url: string, response: Response): Promise<void>
  delete(url: string): Promise<boolean>
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** Zwraca `fetch`, który zapisuje kawałki przerwanych plików modeli i wznawia je. */
export function createResumableFetch(baseFetch: FetchFn, store: PartialStore): FetchFn {
  return async (input, init) => {
    const url = requestUrl(input)
    if (!isAllowedModelUrl(url) || (init?.method && init.method !== 'GET')) return baseFetch(input, init)

    const saved = await store.match(url)
    const savedEtag = saved?.headers.get(ETAG_HEADER) ?? ''
    const prior = saved && savedEtag ? new Uint8Array(await saved.arrayBuffer()) : null

    let response: Response
    let resumed = false
    if (prior && prior.byteLength > 0) {
      const headers = new Headers(init?.headers)
      headers.set('Range', `bytes=${prior.byteLength}-`)
      response = await baseFetch(input, { ...init, headers })
      resumed = response.status === 206 && response.headers.get('etag') === savedEtag
      if (response.status === 206 && !resumed) {
        // Plik na serwerze się zmienił albo nie znamy wersji: kawałek jest bezużyteczny.
        await response.body?.cancel()
        await store.delete(url)
        response = await baseFetch(input, init)
      } else if (!resumed) {
        await store.delete(url)
      }
    } else {
      response = await baseFetch(input, init)
    }
    if (!response.ok || !response.body) return response

    const etag = response.headers.get('etag') ?? ''
    const chunks: Uint8Array[] = resumed && prior ? [prior] : []
    const save = async (): Promise<void> => {
      if (!etag || chunks.length === 0) return
      const blob = new Blob(chunks as BlobPart[])
      await store.put(url, new Response(blob, { headers: { [ETAG_HEADER]: etag } }))
    }

    const reader = response.body.getReader()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (resumed && prior) controller.enqueue(prior)
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (done) {
            await store.delete(url)
            controller.close()
            return
          }
          chunks.push(value)
          controller.enqueue(value)
        } catch (error) {
          await save()
          controller.error(error)
        }
      },
      async cancel(reason) {
        await save()
        await reader.cancel(reason)
      },
    })

    const headers = new Headers(response.headers)
    const restLength = Number(response.headers.get('content-length'))
    if (resumed && prior && Number.isFinite(restLength) && restLength > 0) {
      headers.set('content-length', String(prior.byteLength + restLength))
    }
    headers.delete('content-range')
    return new Response(body, { status: 200, statusText: 'OK', headers })
  }
}
