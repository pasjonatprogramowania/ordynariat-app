/** Lustro modeli na własnym serwerze i wybór źródła pobierania (ADR-0082). */

/** Ścieżka lustra na serwerze aplikacji. */
export const MODEL_MIRROR_PATH = '/models'

/**
 * Adres lustra modeli: `VITE_MODEL_MIRROR_URL` (np. Cloudflare R2, ADR-0099), a gdy pusta —
 * dotychczasowe lustro na własnym serwerze (`<origin>/models`, ADR-0082). `null` = brak źródła.
 */
export function resolveModelMirrorBase(
  configured: string | undefined,
  pageOrigin: string | undefined,
  path: string = MODEL_MIRROR_PATH,
): string | null {
  const raw = (configured ?? '').trim().replace(/\/+$/, '')
  if (raw) {
    try {
      const url = new URL(raw)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.search && !url.hash) return raw
    } catch {
      // Nieprawidłowy adres w zmiennej — zostaje dotychczasowe lustro.
    }
  }
  const origin = (pageOrigin ?? '').trim()
  if (!origin || origin === 'null') return null
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return `${url.origin}${path}`
  } catch {
    return null
  }
}

/** Plik używany do pomiaru prędkości: duży, w manifeście lustra i potrzebny i tak (weryfikator/asystent). */
export const MODEL_MIRROR_PROBE = {
  repo: 'onnx-community/Qwen3-0.6B-ONNX',
  file: 'onnx/model_q4f16.onnx',
  bytes: 256 * 1024,
} as const

export type ModelSource = 'mirror' | 'hf'

export interface ModelSourceProbe {
  source: ModelSource
  ok: boolean
  /** Czas pobrania próbki w ms. */
  ms: number
}

const HF_RESOLVE = /^\/([\w.-]+\/[\w.-]+)\/resolve\/([\w.-]+)\/(.+)$/

/**
 * `https://huggingface.co/<repo>/resolve/main/<plik>` → `<lustro>/<repo>/<plik>`; inna rewizja (np. tag
 * `v1.0.0` modelu OCR) → `<lustro>/<repo>@<rewizja>/<plik>`. Tylko HTTPS z huggingface.co; `..` odrzucone.
 */
export function toMirrorUrl(hfUrl: string, mirrorBase: string): string | null {
  let url: URL
  try {
    url = new URL(hfUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname !== 'huggingface.co') return null
  // `new URL` już rozwinął `..`; sprawdzamy surowy tekst, żeby nie przepuścić ucieczki z repo.
  if (hfUrl.includes('..')) return null
  const match = HF_RESOLVE.exec(url.pathname)
  if (!match) return null
  const [, repo, revision, file] = match
  const dir = revision === 'main' ? repo : `${repo}@${revision}`
  return `${mirrorBase.replace(/\/+$/, '')}/${dir}/${file}`
}

/** Remis, gdy wolniejsze źródło jest wolniejsze o mniej niż 20 %. */
const TIE_RATIO = 1.2

/**
 * Najszybsze działające źródło; przy remisie strefa czasowa `Europe/*` wybiera lustro (serwer w Polsce).
 * Gdy nic nie działa — Hugging Face (lustro mogło jeszcze nie skończyć synchronizacji).
 */
export function pickModelSource(probes: readonly ModelSourceProbe[], timeZone: string): ModelSource {
  const mirror = probes.find((p) => p.source === 'mirror' && p.ok)
  const hf = probes.find((p) => p.source === 'hf' && p.ok)
  if (!mirror) return 'hf'
  if (!hf) return 'mirror'
  const fast = Math.min(mirror.ms, hf.ms)
  const slow = Math.max(mirror.ms, hf.ms)
  if (slow < fast * TIE_RATIO) return timeZone.startsWith('Europe/') ? 'mirror' : 'hf'
  return mirror.ms <= hf.ms ? 'mirror' : 'hf'
}
