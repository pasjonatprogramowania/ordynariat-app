/**
 * Modele lokalne asystenta do wyboru (ADR-0081). Wszystkie: ONNX dla Transformers.js, licencja
 * Apache-2.0, sprawdzone odpowiedzi po polsku. Pliki wag muszą być też w `infra/models/manifest.txt`.
 */
import { VERIFIER_MODEL_ID } from './translatorVerifier.js'

export type AssistantLocalModelKey = 'small' | 'standard' | 'medium'
export type LocalModelDtype = 'q4f16' | 'q8' | 'q4'

export interface LocalModelVariant {
  device: 'webgpu' | 'wasm'
  dtype: LocalModelDtype
  /** Pliki wag w repo (`onnx/...`) — po nich rozpoznajemy wariant w cache. */
  files: readonly string[]
}

export interface LocalTextModel {
  key: AssistantLocalModelKey
  repo: string
  /** Przybliżony rozmiar pobrania wariantu WASM. */
  sizeMb: number
  /** Wariant dla GPU z `shader-f16`; null = model ma tylko wariant WASM. */
  gpu: LocalModelVariant | null
  wasm: LocalModelVariant
}

export const DEFAULT_ASSISTANT_LOCAL_MODEL: AssistantLocalModelKey = 'standard'

/** Od najmniejszego. */
export const ASSISTANT_LOCAL_MODELS: readonly LocalTextModel[] = [
  {
    key: 'small',
    repo: 'onnx-community/Qwen3.5-0.8B-Text-ONNX',
    sizeMb: 570,
    gpu: { device: 'webgpu', dtype: 'q4f16', files: ['onnx/model_q4f16.onnx', 'onnx/model_q4f16.onnx_data'] },
    wasm: { device: 'wasm', dtype: 'q4', files: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data'] },
  },
  {
    key: 'standard',
    repo: VERIFIER_MODEL_ID,
    sizeMb: 620,
    gpu: { device: 'webgpu', dtype: 'q4f16', files: ['onnx/model_q4f16.onnx'] },
    wasm: { device: 'wasm', dtype: 'q8', files: ['onnx/model_quantized.onnx'] },
  },
  {
    key: 'medium',
    repo: 'dx0ne/Bielik-1.5B-v3.0-Instruct-onnx-q4',
    sizeMb: 1180,
    // q4 (MatMulNBits) działa też na WebGPU; na procesorze w jednym wątku 1,5B jest bardzo wolny.
    gpu: { device: 'webgpu', dtype: 'q4', files: ['onnx/model_q4.onnx'] },
    wasm: { device: 'wasm', dtype: 'q4', files: ['onnx/model_q4.onnx'] },
  },
]

/** Wariant to urządzenie i wagi: ten sam q4 może zawieść na GPU, a działać na procesorze. */
export const variantId = (variant: LocalModelVariant): string => `${variant.device}:${variant.dtype}`

export function assistantLocalModel(key: AssistantLocalModelKey): LocalTextModel {
  return ASSISTANT_LOCAL_MODELS.find((m) => m.key === key) ?? ASSISTANT_LOCAL_MODELS[1]!
}

/**
 * Kolejność wariantów do załadowania: GPU (gdy jest `shader-f16`), potem WASM. Bez pobierania tylko
 * warianty z cache; warianty, które już zawiodły na tym urządzeniu, są pomijane.
 */
export function localModelLoadPlan(
  model: LocalTextModel,
  input: {
    hasF16WebGpu: boolean
    cachedDtypes: ReadonlySet<LocalModelDtype>
    allowDownload: boolean
    /** Warianty (`variantId`), które już zawiodły na tym urządzeniu. */
    failedVariants?: ReadonlySet<string>
  },
): LocalModelVariant[] {
  const plan = (input.hasF16WebGpu && model.gpu ? [model.gpu, model.wasm] : [model.wasm]).filter(
    (variant) => !input.failedVariants?.has(variantId(variant)),
  )
  return input.allowDownload ? plan : plan.filter((variant) => input.cachedDtypes.has(variant.dtype))
}
