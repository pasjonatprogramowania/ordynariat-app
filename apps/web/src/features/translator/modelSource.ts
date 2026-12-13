import {
  MODEL_MIRROR_PROBE,
  pickModelSource,
  toMirrorUrl,
  type ModelSource,
  type ModelSourceProbe,
} from '@ordynariat/shared'

/** Limit pomiaru jednego źródła; wolniejsze uznajemy za niedziałające. */
const PROBE_TIMEOUT_MS = 8000

export interface ModelFetchOptions {
  fetch: typeof fetch
  /** Adres lustra, np. `https://<serwer>/models`. */
  mirrorBase: string
  /** Strefa czasowa urządzenia — podpowiedź lokalizacji przy remisie. */
  timeZone: string
}

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/**
 * `fetch` dla Transformers.js (ADR-0082): pliki z Hugging Face pobiera z szybszego źródła.
 * Pomiar raz na worker, przy pierwszym pliku modelu; adres w cache zostaje adresem HF.
 */
export function createModelFetch(options: ModelFetchOptions) {
  let chosen: Promise<ModelSource> | null = null

  const combineSignal = (signal?: AbortSignal): AbortSignal => {
    const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    if (!signal) return timeout
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([timeout, signal])
    const controller = new AbortController()
    const abortFrom = (src: AbortSignal) => controller.abort(src.reason)
    if (signal.aborted) abortFrom(signal)
    else {
      signal.addEventListener('abort', () => abortFrom(signal), { once: true })
      timeout.addEventListener('abort', () => abortFrom(timeout), { once: true })
    }
    return controller.signal
  }

  const probe = async (source: ModelSource, url: string, signal?: AbortSignal): Promise<ModelSourceProbe> => {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
    const started = performance.now()
    try {
      const response = await options.fetch(url, {
        headers: { Range: `bytes=0-${MODEL_MIRROR_PROBE.bytes - 1}` },
        cache: 'no-store',
        signal: combineSignal(signal),
      })
      const contentType = (response.headers?.get('content-type') ?? '').toLowerCase()
      if (!response.ok || contentType.includes('text/html')) return { source, ok: false, ms: 0 }
      await response.arrayBuffer()
      return { source, ok: true, ms: performance.now() - started }
    } catch (err) {
      if (signal?.aborted) throw err
      return { source, ok: false, ms: 0 }
    }
  }

  // Po kolei, nie równolegle: oba pomiary dzieliłyby to samo łącze.
  const choose = (signal?: AbortSignal): Promise<ModelSource> => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    if (!chosen) {
      const pending = (async () => {
        const hfUrl = `https://huggingface.co/${MODEL_MIRROR_PROBE.repo}/resolve/main/${MODEL_MIRROR_PROBE.file}`
        const mirrorUrl = toMirrorUrl(hfUrl, options.mirrorBase)
        const probes = [
          mirrorUrl
            ? await probe('mirror', mirrorUrl, signal)
            : { source: 'mirror' as const, ok: false, ms: 0 },
        ]
        probes.push(await probe('hf', hfUrl, signal))
        return pickModelSource(probes, options.timeZone)
      })().catch((err) => {
        if (chosen === pending) chosen = null
        throw err
      })
      chosen = pending
    }
    return chosen
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal ?? undefined
    const mirrorUrl = toMirrorUrl(requestUrl(input), options.mirrorBase)
    if (mirrorUrl && (await choose(signal)) === 'mirror') {
      try {
        const response = await options.fetch(mirrorUrl, init)
        // Plik spoza manifestu albo lustro w trakcie synchronizacji (lub HTML fallback): ten sam plik z Hugging Face.
        const contentType = (response.headers?.get('content-type') ?? '').toLowerCase()
        if (response.ok && !contentType.includes('text/html')) return response
      } catch (err) {
        if (init?.signal?.aborted) throw err
        // Lustro chwilowo niedostępne — niżej Hugging Face.
      }
    }
    return options.fetch(input, init)
  }
}
