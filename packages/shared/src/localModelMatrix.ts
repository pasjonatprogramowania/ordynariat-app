/**
 * Macierz modeli asystenta (#463): odtwarza bez pobierania wag wynik wyboru modelu/wariantu
 * dla profili urządzeń i backendów. Czysty moduł — zero Vue, sieci i fs.
 */
import {
  assessModelCompatibility,
  assistantLocalModel,
  isLocalModelSupported,
  localModelLoadPlan,
  variantId,
} from './localModels.js'
import type {
  AssistantLocalModelKey,
  DeviceCompatibilityInput,
  ModelCompatibilityAssessment,
} from './localModels.js'

export type MatrixBackend = 'gpu' | 'wasm'
export type MatrixOutcome = 'run' | 'guard'

export interface MatrixProfile {
  id: string
  backend: MatrixBackend
  /** Co profil odwzorowuje w Chromium (flagi, emulacja). */
  description: string
  device: DeviceCompatibilityInput
}

export interface MatrixRow {
  profile: string
  backend: MatrixBackend
  model: AssistantLocalModelKey
  repo: string
  /** 'run' = model da się uruchomić (wspierany i plan ładowania niepusty); 'guard' = UI go blokuje. */
  outcome: MatrixOutcome
  expected: MatrixOutcome
  ok: boolean
  /** Kolejność wariantów z localModelLoadPlan, np. ['webgpu:q4f16', 'wasm:q8']. */
  variants: string[]
  compatibility: ModelCompatibilityAssessment
}

export const MATRIX_MODELS: readonly AssistantLocalModelKey[] = ['small', 'standard', 'medium']

export const MATRIX_PROFILES: readonly MatrixProfile[] = [
  {
    id: 'desktop-gpu-f16',
    backend: 'gpu',
    description: 'Chromium z WebGPU i shader-f16 (desktop)',
    device: { hasWebGpu: true, hasF16WebGpu: true, deviceMemoryGb: 16, isMobile: false },
  },
  {
    id: 'pixel-7-gpu-f16',
    backend: 'gpu',
    description: 'Emulacja Pixel 7 z WebGPU i shader-f16',
    device: { hasWebGpu: true, hasF16WebGpu: true, deviceMemoryGb: 8, isMobile: true },
  },
  {
    id: 'desktop-no-gpu',
    backend: 'wasm',
    description: 'Chromium z --disable-gpu (tylko WASM)',
    device: { hasWebGpu: false, hasF16WebGpu: false, deviceMemoryGb: 16, isMobile: false },
  },
  {
    id: 'gpu-without-f16',
    backend: 'wasm',
    description: 'WebGPU bez shader-f16 (ładowanie przez WASM)',
    device: { hasWebGpu: true, hasF16WebGpu: false, deviceMemoryGb: 8, isMobile: false },
  },
  {
    id: 'pixel-7-no-gpu',
    backend: 'wasm',
    description: 'Emulacja Pixel 7 z --disable-gpu',
    device: { hasWebGpu: false, hasF16WebGpu: false, deviceMemoryGb: 8, isMobile: true },
  },
  {
    id: 'phone-3gb-no-gpu',
    backend: 'wasm',
    description: 'Słabszy telefon: 3 GB RAM, bez WebGPU',
    device: { hasWebGpu: false, hasF16WebGpu: false, deviceMemoryGb: 3, isMobile: true },
  },
]

/** Oczekiwanie z ADR-0083/ADR-0091 i pomiaru z 2026-12-12: na GPU wszystko działa; bez f16 mały Qwen ma guard. */
export function expectedOutcome(backend: MatrixBackend, model: AssistantLocalModelKey): MatrixOutcome {
  return backend === 'wasm' && model === 'small' ? 'guard' : 'run'
}

/** Buduje wiersze macierzy: profile zewnętrznie, modele wewnętrznie, w kolejności tablic. */
export function modelMatrix(
  options: { backend?: MatrixBackend; models?: readonly AssistantLocalModelKey[] } = {},
): MatrixRow[] {
  const models = options.models ?? MATRIX_MODELS
  const rows: MatrixRow[] = []
  for (const profile of MATRIX_PROFILES) {
    if (options.backend !== undefined && profile.backend !== options.backend) continue
    for (const model of models) {
      const spec = assistantLocalModel(model)
      const plan = localModelLoadPlan(spec, {
        hasF16WebGpu: profile.device.hasF16WebGpu,
        cachedDtypes: new Set(),
        allowDownload: true,
      })
      const supported = isLocalModelSupported(spec, profile.device)
      const outcome: MatrixOutcome = supported && plan.length > 0 ? 'run' : 'guard'
      const expected = expectedOutcome(profile.backend, model)
      rows.push({
        profile: profile.id,
        backend: profile.backend,
        model,
        repo: spec.repo,
        outcome,
        expected,
        ok: outcome === expected,
        variants: supported ? plan.map(variantId) : [],
        compatibility: assessModelCompatibility(spec, profile.device),
      })
    }
  }
  return rows
}
