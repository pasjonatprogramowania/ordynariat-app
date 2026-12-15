/**
 * Modele lokalne ONNX (ADR-0082, ADR-0083, #484).
 * Zero zależności od Vue i sieci. Wszystkie aktywne modele w UI mieszczą shardy poniżej 2 GiB.
 */
import { VERIFIER_MODEL_ID } from './translatorVerifier.js'

export type AssistantLocalModelKey = 'small' | 'standard' | 'medium' | 'mediumPlus' | 'large' | 'largePlus'
export type LocalOcrModelKey = 'standard' | 'large' | 'largePlus'
export type LocalMtModelKey = 'standard' | 'large' | 'largePlus'
export type LocalModelDtype = 'q4f16' | 'q8' | 'q4' | 'fp32'
export type LocalModelBackend = 'webgpu' | 'wasm'
export type LocalModelWarningLevel = 'none' | 'medium' | 'high'
export type LocalModelPipeline =
  'text-generation' | 'automatic-speech-recognition' | 'ocr-wasm' | 'image-text-to-text' | 'translation'

export interface LocalModelVariant {
  device: LocalModelBackend
  dtype: LocalModelDtype
  /** Pliki wag w repo (`onnx/...`) — po nich rozpoznajemy wariant w cache. */
  files: readonly string[]
}

export interface LocalModelMetadata {
  repo: string
  dtypeGpu: LocalModelDtype | null
  dtypeWasm: LocalModelDtype
  /** Przybliżony rozmiar pobrania w MB (wariant domyślny dla urządzenia). */
  sizeMb: number
  /** Rozmiar pobrania dla GPU (jeśli różni się od WASM). */
  gpuSizeMb?: number
  /** Szacowane zapotrzebowanie na RAM/VRAM podczas wnioskowania w MB. */
  estimatedRamMb: number
  /** Największy pojedynczy plik wagi w MB (przeglądarka ogranicza ArrayBuffer do < 2048 MB). */
  maxShardMb: number
  recommendedBackend: LocalModelBackend
  warningLevel: LocalModelWarningLevel
  license: string
  supportedPipeline: LocalModelPipeline
}

export interface LocalTextModel extends LocalModelMetadata {
  key: AssistantLocalModelKey
  /** Wariant dla GPU z `shader-f16`; null = model ma tylko wariant WASM. */
  gpu: LocalModelVariant | null
  wasm: LocalModelVariant
  /** Czy szablon czatu modelu obsługuje znaczniki `<tool_call>` z workerowego runnera. */
  supportsTools: boolean
  /**
   * Model działa wyłącznie na WebGPU z shader-f16 (#460, ADR-0083): wariant WASM nie ma kernela
   * GatherBlockQuantized, więc bez f16 nie oferujemy go do pobrania ani ładowania.
   */
  requiresF16WebGpu?: boolean
}

export interface LocalOcrModel extends LocalModelMetadata {
  key: LocalOcrModelKey
  promptTask?: string
}

export interface LocalMtModel extends LocalModelMetadata {
  key: LocalMtModelKey
  langScheme: 'm2m100' | 'nllb200'
}

export interface DeferredLocalModel {
  repo: string
  category: 'assistant' | 'stt' | 'mt'
  decision: 'defer'
  reason: string
}

export interface DeviceCompatibilityInput {
  hasWebGpu: boolean
  hasF16WebGpu: boolean
  deviceMemoryGb?: number
  isMobile: boolean
  /** iOS/iPadOS (WebKit): karta ma ok. 2 GB pamięci niezależnie od RAM telefonu (#462, ORT #33793). */
  isIos?: boolean
}

export type CompatibilityReason = 'mobile' | 'no-webgpu' | 'low-memory' | 'slow-wasm'

export interface ModelCompatibilityAssessment {
  level: 'ok' | 'caution' | 'warning'
  reasons: CompatibilityReason[]
}

/** Przybliżony limit pamięci jednej karty Safari na iOS (#462, ORT #33793). */
export const IOS_TAB_MEMORY_MB = 2048
/** Konserwatywny budżet na Androidzie, gdy przeglądarka nie podaje deviceMemory (#462). */
const ANDROID_UNKNOWN_MEMORY_MB = 2048

export const DEFAULT_ASSISTANT_LOCAL_MODEL: AssistantLocalModelKey = 'standard'
export const DEFAULT_LOCAL_OCR_MODEL: LocalOcrModelKey = 'standard'
export const DEFAULT_LOCAL_MT_MODEL: LocalMtModelKey = 'standard'

/** Modele asystenta od najmniejszego: Mały/Mały+/Średni zostają bez zmian, dochodzą Średni+, Duży i Duży+. */
export const ASSISTANT_LOCAL_MODELS: readonly LocalTextModel[] = [
  {
    key: 'small',
    repo: 'onnx-community/Qwen3.5-0.8B-Text-ONNX',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q4',
    sizeMb: 570,
    estimatedRamMb: 1200,
    maxShardMb: 570,
    recommendedBackend: 'webgpu',
    warningLevel: 'none',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: true,
    requiresF16WebGpu: true,
    gpu: { device: 'webgpu', dtype: 'q4f16', files: ['onnx/model_q4f16.onnx', 'onnx/model_q4f16.onnx_data'] },
    wasm: { device: 'wasm', dtype: 'q4', files: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data'] },
  },
  {
    key: 'standard',
    repo: VERIFIER_MODEL_ID,
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    sizeMb: 620,
    estimatedRamMb: 1300,
    maxShardMb: 620,
    recommendedBackend: 'webgpu',
    warningLevel: 'none',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: true,
    gpu: { device: 'webgpu', dtype: 'q4f16', files: ['onnx/model_q4f16.onnx'] },
    wasm: { device: 'wasm', dtype: 'q8', files: ['onnx/model_quantized.onnx'] },
  },
  {
    key: 'medium',
    repo: 'dx0ne/Bielik-1.5B-v3.0-Instruct-onnx-q4',
    dtypeGpu: 'q4',
    dtypeWasm: 'q4',
    sizeMb: 1180,
    estimatedRamMb: 2400,
    maxShardMb: 1180,
    recommendedBackend: 'webgpu',
    warningLevel: 'medium',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: true,
    gpu: { device: 'webgpu', dtype: 'q4', files: ['onnx/model_q4.onnx'] },
    wasm: { device: 'wasm', dtype: 'q4', files: ['onnx/model_q4.onnx'] },
  },
  {
    key: 'mediumPlus',
    repo: 'onnx-community/Qwen3.5-2B-ONNX',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q4',
    sizeMb: 1465,
    gpuSizeMb: 1320,
    estimatedRamMb: 3200,
    maxShardMb: 1153,
    recommendedBackend: 'webgpu',
    warningLevel: 'medium',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: true,
    gpu: {
      device: 'webgpu',
      dtype: 'q4f16',
      files: [
        'onnx/decoder_model_merged_q4f16.onnx',
        'onnx/decoder_model_merged_q4f16.onnx_data',
        'onnx/embed_tokens_q4f16.onnx',
        'onnx/embed_tokens_q4f16.onnx_data',
      ],
    },
    wasm: {
      device: 'wasm',
      dtype: 'q4',
      files: [
        'onnx/decoder_model_merged_q4.onnx',
        'onnx/decoder_model_merged_q4.onnx_data',
        'onnx/embed_tokens_q4.onnx',
        'onnx/embed_tokens_q4.onnx_data',
      ],
    },
  },
  {
    key: 'large',
    repo: 'onnx-community/Qwen3-4B-Instruct-2507-ONNX',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q4',
    sizeMb: 3779,
    gpuSizeMb: 2756,
    estimatedRamMb: 6200,
    maxShardMb: 1997,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: true,
    gpu: {
      device: 'webgpu',
      dtype: 'q4f16',
      files: ['onnx/model_q4f16.onnx', 'onnx/model_q4f16.onnx_data', 'onnx/model_q4f16.onnx_data_1'],
    },
    wasm: {
      device: 'wasm',
      dtype: 'q4',
      files: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data', 'onnx/model_q4.onnx_data_1'],
    },
  },
  {
    key: 'largePlus',
    repo: 'onnx-community/gemma-4-E4B-it-ONNX',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q4',
    sizeMb: 5356,
    gpuSizeMb: 4679,
    estimatedRamMb: 8500,
    maxShardMb: 1997,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'Apache-2.0',
    supportedPipeline: 'text-generation',
    supportsTools: false,
    gpu: {
      device: 'webgpu',
      dtype: 'q4f16',
      files: [
        'onnx/decoder_model_merged_q4f16.onnx',
        'onnx/decoder_model_merged_q4f16.onnx_data',
        'onnx/decoder_model_merged_q4f16.onnx_data_1',
        'onnx/embed_tokens_q4f16.onnx',
        'onnx/embed_tokens_q4f16.onnx_data',
      ],
    },
    wasm: {
      device: 'wasm',
      dtype: 'q4',
      files: [
        'onnx/decoder_model_merged_q4.onnx',
        'onnx/decoder_model_merged_q4.onnx_data',
        'onnx/decoder_model_merged_q4.onnx_data_1',
        'onnx/embed_tokens_q4.onnx',
        'onnx/embed_tokens_q4.onnx_data',
        'onnx/embed_tokens_q4.onnx_data_1',
      ],
    },
  },
]

export const LOCAL_OCR_MODELS: readonly LocalOcrModel[] = [
  {
    key: 'standard',
    repo: 'llamaindex/OCRia-nano-1',
    dtypeGpu: null,
    dtypeWasm: 'fp32',
    sizeMb: 2,
    estimatedRamMb: 120,
    maxShardMb: 2,
    recommendedBackend: 'wasm',
    warningLevel: 'none',
    license: 'Open RAIL-M',
    supportedPipeline: 'ocr-wasm',
  },
  {
    key: 'large',
    repo: 'onnx-community/Florence-2-large-ft',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    sizeMb: 1257,
    gpuSizeMb: 820,
    estimatedRamMb: 2600,
    maxShardMb: 349,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'MIT',
    supportedPipeline: 'image-text-to-text',
    promptTask: '<OCR>',
  },
  {
    key: 'largePlus',
    repo: 'onnx-community/Qwen2-VL-2B-Instruct',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    sizeMb: 2334,
    gpuSizeMb: 2545,
    estimatedRamMb: 5200,
    maxShardMb: 1474,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'Apache-2.0',
    supportedPipeline: 'image-text-to-text',
    promptTask: 'Odczytaj dokładnie cały widoczny tekst z obrazu bez komentarzy.',
  },
]

export const LOCAL_MT_MODELS: readonly LocalMtModel[] = [
  {
    key: 'standard',
    repo: 'Xenova/m2m100_418M',
    dtypeGpu: 'q8',
    dtypeWasm: 'q8',
    sizeMb: 600,
    estimatedRamMb: 1400,
    maxShardMb: 600,
    recommendedBackend: 'wasm',
    warningLevel: 'none',
    license: 'MIT',
    supportedPipeline: 'translation',
    langScheme: 'm2m100',
  },
  {
    key: 'large',
    repo: 'Xenova/nllb-200-distilled-600M',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    sizeMb: 1726,
    gpuSizeMb: 2405,
    estimatedRamMb: 3200,
    maxShardMb: 612,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'CC-BY-NC-4.0',
    supportedPipeline: 'translation',
    langScheme: 'nllb200',
  },
  {
    key: 'largePlus',
    repo: 'nssim516/nllb-200-distilled-1.3B-ONNX',
    dtypeGpu: null,
    dtypeWasm: 'q8',
    sizeMb: 1575,
    estimatedRamMb: 3800,
    maxShardMb: 839,
    recommendedBackend: 'wasm',
    warningLevel: 'high',
    license: 'CC-BY-NC-4.0',
    supportedPipeline: 'translation',
    langScheme: 'nllb200',
  },
]

/** Modele zweryfikowane i świadomie odłożone (ADR-0083 § 2). */
export const DEFERRED_LOCAL_MODELS: readonly DeferredLocalModel[] = [
  {
    repo: 'jglowa/Bielik-4.5B-v3.0-Instruct-ONNX-INT4',
    category: 'assistant',
    decision: 'defer',
    reason:
      'Pojedynczy plik onnx/model_q4.onnx_data ma 2653 MB (> 2 GiB limit ArrayBuffer/WASM32 w Chromium) i brak szablonu chat_template.',
  },
  {
    repo: 'onnx-community/nemotron-3.5-asr-streaming-0.6b-onnx-int4',
    category: 'stt',
    decision: 'defer',
    reason:
      'Niestandardowy transducer (encoder/decoder/joint + silero_vad) bez standardowego pipeline automatic-speech-recognition w Transformers.js v4.3.2.',
  },
  {
    repo: 'andrewleech/qwen3-asr-0.6b-onnx',
    category: 'stt',
    decision: 'defer',
    reason:
      'model_type qwen3_asr nie występuje w Transformers.js v4.3.2 (0 dopasowań w runtime) i wymaga osobnego dekodera.',
  },
  {
    repo: 'kotodub-studio/nllb-200-distilled-1.3B-onnx-q8',
    category: 'mt',
    decision: 'defer',
    reason: 'Pojedynczy shard decoder_model_merged_quantized.onnx_data ma 2105 MB (> 2 GiB w przeglądarce).',
  },
]

export const variantId = (variant: LocalModelVariant): string => `${variant.device}:${variant.dtype}`

export function assistantLocalModel(key: AssistantLocalModelKey): LocalTextModel {
  return ASSISTANT_LOCAL_MODELS.find((m) => m.key === key) ?? ASSISTANT_LOCAL_MODELS[1]!
}

export function localOcrModel(key: unknown): LocalOcrModel {
  return LOCAL_OCR_MODELS.find((m) => m.key === key) ?? LOCAL_OCR_MODELS[0]!
}

export function localMtModel(key: unknown): LocalMtModel {
  return LOCAL_MT_MODELS.find((m) => m.key === key) ?? LOCAL_MT_MODELS[0]!
}

export function localModelLoadPlan(
  model: LocalTextModel,
  input: {
    hasF16WebGpu: boolean
    cachedDtypes: ReadonlySet<LocalModelDtype>
    allowDownload: boolean
    failedVariants?: ReadonlySet<string>
  },
): LocalModelVariant[] {
  const gpuVariants: LocalModelVariant[] = input.hasF16WebGpu && model.gpu ? [model.gpu] : []
  // Model z requiresF16WebGpu (#460) nie ma bezpiecznego wariantu WASM: po awarii GPU nie wracamy do procesora.
  const candidates = model.requiresF16WebGpu ? gpuVariants : [...gpuVariants, model.wasm]
  const plan = candidates.filter((variant) => !input.failedVariants?.has(variantId(variant)))
  return input.allowDownload ? plan : plan.filter((variant) => input.cachedDtypes.has(variant.dtype))
}

/** Czy model da się uruchomić na urządzeniu (#460): mały Qwen wymaga WebGPU z shader-f16. */
export function isLocalModelSupported(
  model: Pick<LocalTextModel, 'requiresF16WebGpu'>,
  device: Pick<DeviceCompatibilityInput, 'hasF16WebGpu'>,
): boolean {
  return !model.requiresF16WebGpu || device.hasF16WebGpu
}

/** Ocenia ryzyko pamięci i wolnej pracy modelu na danym urządzeniu (#484). */
export function assessModelCompatibility(
  model: Pick<LocalModelMetadata, 'estimatedRamMb' | 'recommendedBackend' | 'warningLevel'>,
  device: DeviceCompatibilityInput,
): ModelCompatibilityAssessment {
  if (model.warningLevel === 'none') return { level: 'ok', reasons: [] }

  const reasons: CompatibilityReason[] = []
  if (device.isMobile) reasons.push('mobile')
  if (model.recommendedBackend === 'webgpu' && (!device.hasWebGpu || !device.hasF16WebGpu)) {
    reasons.push('no-webgpu')
    reasons.push('slow-wasm')
  }
  const deviceMb = typeof device.deviceMemoryGb === 'number' ? device.deviceMemoryGb * 1024 : undefined
  const unknownMobileMb = device.isMobile ? ANDROID_UNKNOWN_MEMORY_MB : undefined
  // Na iOS decyduje limit karty, nie RAM telefonu (Safari i tak nie podaje deviceMemory).
  const availableMb = device.isIos
    ? Math.min(deviceMb ?? IOS_TAB_MEMORY_MB, IOS_TAB_MEMORY_MB)
    : (deviceMb ?? unknownMobileMb)
  if (availableMb !== undefined && model.estimatedRamMb > availableMb * 0.75) {
    reasons.push('low-memory')
  }

  const level =
    reasons.includes('low-memory') || (device.isMobile && model.warningLevel === 'high')
      ? 'warning'
      : 'caution'
  return { level, reasons }
}

const OOM_GPU_PATTERN =
  /out of memory|oom|allocation failed|array buffer|memoryaccessoutofbounds|webgpu|shader-f16|createbuffer|device lost|rangeerror/i

export function isOomOrGpuError(error: unknown): boolean {
  if (error instanceof RangeError) return true
  const message =
    error instanceof Error ? `${error.name} ${error.message}` : typeof error === 'string' ? error : ''
  return OOM_GPU_PATTERN.test(message)
}

export const fallbackAssistantModelKey = (_key: AssistantLocalModelKey): AssistantLocalModelKey =>
  DEFAULT_ASSISTANT_LOCAL_MODEL
export const fallbackSttSize = (_size: string): 'fast' => 'fast'
export const fallbackOcrModelKey = (_key: LocalOcrModelKey): LocalOcrModelKey => DEFAULT_LOCAL_OCR_MODEL
export const fallbackMtModelKey = (_key: LocalMtModelKey): LocalMtModelKey => DEFAULT_LOCAL_MT_MODEL

const FLORES_CODES: Record<string, string> = {
  af: 'afr_Latn',
  ar: 'arb_Arab',
  ast: 'ast_Latn',
  az: 'azj_Latn',
  ba: 'bak_Cyrl',
  be: 'bel_Cyrl',
  bg: 'bul_Cyrl',
  bn: 'ben_Beng',
  bs: 'bos_Latn',
  ca: 'cat_Latn',
  ceb: 'ceb_Latn',
  cs: 'ces_Latn',
  cy: 'cym_Latn',
  da: 'dan_Latn',
  de: 'deu_Latn',
  el: 'ell_Grek',
  en: 'eng_Latn',
  es: 'spa_Latn',
  et: 'est_Latn',
  fa: 'pes_Arab',
  fi: 'fin_Latn',
  fr: 'fra_Latn',
  ga: 'gle_Latn',
  gl: 'glg_Latn',
  gu: 'guj_Gujr',
  he: 'heb_Hebr',
  hi: 'hin_Deva',
  hr: 'hrv_Latn',
  ht: 'hat_Latn',
  hu: 'hun_Latn',
  hy: 'hye_Armn',
  id: 'ind_Latn',
  ilo: 'ilo_Latn',
  is: 'isl_Latn',
  it: 'ita_Latn',
  ja: 'jpn_Jpan',
  jv: 'jav_Latn',
  ka: 'kat_Geor',
  kk: 'kaz_Cyrl',
  km: 'khm_Khmr',
  kn: 'kan_Knda',
  ko: 'kor_Hang',
  lb: 'ltz_Latn',
  lo: 'lao_Laoo',
  lt: 'lit_Latn',
  lv: 'lvs_Latn',
  mk: 'mkd_Cyrl',
  ml: 'mal_Mlym',
  mr: 'mar_Deva',
  ms: 'zsm_Latn',
  my: 'mya_Mymr',
  ne: 'npi_Deva',
  nl: 'nld_Latn',
  no: 'nob_Latn',
  oc: 'oci_Latn',
  or: 'ory_Orya',
  pa: 'pan_Guru',
  pl: 'pol_Latn',
  pt: 'por_Latn',
  ro: 'ron_Latn',
  ru: 'rus_Cyrl',
  sd: 'snd_Arab',
  si: 'sin_Sinh',
  sk: 'slk_Latn',
  sl: 'slv_Latn',
  sq: 'als_Latn',
  sr: 'srp_Cyrl',
  su: 'sun_Latn',
  sv: 'swe_Latn',
  sw: 'swh_Latn',
  ta: 'tam_Taml',
  th: 'tha_Thai',
  tl: 'tgl_Latn',
  tr: 'tur_Latn',
  uk: 'ukr_Cyrl',
  ur: 'urd_Arab',
  uz: 'uzn_Latn',
  vi: 'vie_Latn',
  yi: 'ydd_Hebr',
  zh: 'zho_Hans',
}

export function toNllbLangCode(code: string): string {
  return FLORES_CODES[code] ?? `${code}_Latn`
}
