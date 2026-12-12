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
 * `fetch` dla Transformers.js (ADR-0081): pliki z Hugging Face pobiera z szybszego źródła.
 * Pomiar raz na worker, przy pierwszym pliku modelu; adres w cache zostaje adresem HF.
 */
export function createModelFetch(options: ModelFetchOptions) {
  let chosen: Promise<ModelSource> | null = null

  const probe = async (source: ModelSource, url: string): Promise<ModelSourceProbe> => {
    const started = performance.now()
    try {
      const response = await options.fetch(url, {
        headers: { Range: `bytes=0-${MODEL_MIRROR_PROBE.bytes - 1}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      })
      const contentType = (response.headers?.get('content-type') ?? '').toLowerCase()
      if (!response.ok || contentType.includes('text/html')) return { source, ok: false, ms: 0 }
      await response.arrayBuffer()
      return { source, ok: true, ms: performance.now() - started }
    } catch {
      return { source, ok: false, ms: 0 }
    }
  }

  // Po kolei, nie równolegle: oba pomiary dzieliłyby to samo łącze.
  const choose = (): Promise<ModelSource> =>
    (chosen ??= (async () => {
      const hfUrl = `https://huggingface.co/${MODEL_MIRROR_PROBE.repo}/resolve/main/${MODEL_MIRROR_PROBE.file}`
      const mirrorUrl = toMirrorUrl(hfUrl, options.mirrorBase)
      const probes = [
        mirrorUrl ? await probe('mirror', mirrorUrl) : { source: 'mirror' as const, ok: false, ms: 0 },
      ]
      probes.push(await probe('hf', hfUrl))
      return pickModelSource(probes, options.timeZone)
    })())

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const mirrorUrl = toMirrorUrl(requestUrl(input), options.mirrorBase)
    if (mirrorUrl && (await choose()) === 'mirror') {
      try {
        const response = await options.fetch(mirrorUrl, init)
        // Plik spoza manifestu albo lustro w trakcie synchronizacji (lub HTML fallback): ten sam plik z Hugging Face.
        const contentType = (response.headers?.get('content-type') ?? '').toLowerCase()
        if (response.ok && !contentType.includes('text/html')) return response
      } catch {
        // Lustro chwilowo niedostępne — niżej Hugging Face.
      }
    }
    return options.fetch(input, init)
  }
}
