/**
 * Kontrakty, stałe i logika wyboru dostawcy Cloudflare Workers AI (ADR-0080, #481, #482, #486).
 * Zero zależności od Vue i zero sekretów po stronie klienta.
 */
import { z } from 'zod'

export const CLOUDFLARE_CONSENT_VERSION = '2026-12-13-v1'
export const CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY = 'ordynariat:cloudflare:transcription-consent-v1'
export const LIVE_STT_SIZE_STORAGE_KEY = 'ordynariat:live-stt-size-v1'
export const LIVE_PROVIDER_STORAGE_KEY = 'ordynariat:live-provider-v1'
export const TRANSLATOR_PROVIDER_STORAGE_KEY = 'ordynariat:translator-provider-v1'

export const CLOUDFLARE_DEFAULT_MODELS = {
  chat: '@cf/google/gemma-4-26b-a4b-it',
  chatFallback: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  stt: '@cf/openai/whisper-large-v3-turbo',
  ocr: '@cf/google/gemma-4-26b-a4b-it',
} as const

export type LocalSttSize = 'fast' | 'accurate' | 'precise' | 'large' | 'largePlus'
export type AiExecutionProvider = 'auto' | 'cloudflare' | 'local'

export interface LocalSttModelOption {
  size: LocalSttSize
  modelId: string
  /** Alias spójny z rejestrem modeli (`repo`). */
  repo: string
  dtypeGpu: 'q4f16' | 'q8' | null
  dtypeWasm: 'q8'
  estimatedMb: number
  sizeMb: number
  estimatedRamMb: number
  maxShardMb: number
  recommendedBackend: 'webgpu' | 'wasm'
  warningLevel: 'none' | 'medium' | 'high'
  license: string
  supportedPipeline: 'automatic-speech-recognition'
  requiresHighMemory: boolean
}

export const LOCAL_STT_MODELS: Record<LocalSttSize, LocalSttModelOption> = {
  fast: {
    size: 'fast',
    modelId: 'onnx-community/whisper-base',
    repo: 'onnx-community/whisper-base',
    dtypeGpu: 'q8',
    dtypeWasm: 'q8',
    estimatedMb: 150,
    sizeMb: 150,
    estimatedRamMb: 550,
    maxShardMb: 100,
    recommendedBackend: 'wasm',
    warningLevel: 'none',
    license: 'Apache-2.0',
    supportedPipeline: 'automatic-speech-recognition',
    requiresHighMemory: false,
  },
  accurate: {
    size: 'accurate',
    modelId: 'onnx-community/whisper-small',
    repo: 'onnx-community/whisper-small',
    dtypeGpu: 'q8',
    dtypeWasm: 'q8',
    estimatedMb: 480,
    sizeMb: 480,
    estimatedRamMb: 1200,
    maxShardMb: 294,
    recommendedBackend: 'wasm',
    warningLevel: 'none',
    license: 'MIT',
    supportedPipeline: 'automatic-speech-recognition',
    requiresHighMemory: false,
  },
  precise: {
    size: 'precise',
    modelId: 'Xenova/whisper-medium',
    repo: 'Xenova/whisper-medium',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    estimatedMb: 1450,
    sizeMb: 1571,
    estimatedRamMb: 2800,
    maxShardMb: 441,
    recommendedBackend: 'webgpu',
    warningLevel: 'medium',
    license: 'Apache-2.0',
    supportedPipeline: 'automatic-speech-recognition',
    requiresHighMemory: true,
  },
  large: {
    size: 'large',
    modelId: 'onnx-community/whisper-large-v3-turbo',
    repo: 'onnx-community/whisper-large-v3-turbo',
    dtypeGpu: 'q4f16',
    dtypeWasm: 'q8',
    estimatedMb: 1861,
    sizeMb: 1861,
    estimatedRamMb: 3200,
    maxShardMb: 615,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'MIT',
    supportedPipeline: 'automatic-speech-recognition',
    requiresHighMemory: true,
  },
  largePlus: {
    size: 'largePlus',
    modelId: 'Xenova/whisper-large-v3',
    repo: 'Xenova/whisper-large-v3',
    dtypeGpu: 'q8',
    dtypeWasm: 'q8',
    estimatedMb: 3129,
    sizeMb: 3129,
    estimatedRamMb: 5600,
    maxShardMb: 873,
    recommendedBackend: 'webgpu',
    warningLevel: 'high',
    license: 'Apache-2.0',
    supportedPipeline: 'automatic-speech-recognition',
    requiresHighMemory: true,
  },
}

export const DEFAULT_LOCAL_STT_SIZE: LocalSttSize = 'fast'

export function resolveLocalSttModel(size: unknown): LocalSttModelOption {
  if (
    size === 'accurate' ||
    size === 'precise' ||
    size === 'large' ||
    size === 'largePlus' ||
    size === 'fast'
  ) {
    return LOCAL_STT_MODELS[size]
  }
  return LOCAL_STT_MODELS[DEFAULT_LOCAL_STT_SIZE]
}

/**
 * Wybór dostawcy transkrypcji/tłumaczenia (#486):
 * - dla zalogowanego użytkownika online przy skonfigurowanym Cloudflare domyślny jest `cloudflare`,
 * - gość, tryb offline lub brak konfiguracji na serwerze wracają bez błędu do `local`.
 */
export function resolveTranscriptionProvider(input: {
  isAuthenticated: boolean
  isOnline: boolean
  cloudflareAvailable: boolean
  preference: AiExecutionProvider
}): 'cloudflare' | 'local' {
  if (input.preference === 'local') return 'local'
  if (input.isAuthenticated && input.isOnline && input.cloudflareAvailable) {
    return 'cloudflare'
  }
  return 'local'
}

export const cloudflareAiStatusSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  chatModel: z.string(),
  sttModel: z.string(),
  ocrModel: z.string(),
})
export type CloudflareAiStatus = z.infer<typeof cloudflareAiStatusSchema>

export const cloudflareAdminConfigSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  accountId: z.string(),
  apiTokenMasked: z.string(),
  apiTokenSource: z.enum(['db', 'env', 'none']),
  chatModel: z.string(),
  chatFallbackModel: z.string(),
  sttModel: z.string(),
  ocrModel: z.string(),
  updatedAt: z.string(),
})
export type CloudflareAdminConfig = z.infer<typeof cloudflareAdminConfigSchema>

export interface CloudflareAdminConfigUpdate {
  enabled: boolean
  accountId: string
  apiToken?: string
  clearToken?: boolean
  chatModel: string
  chatFallbackModel: string
  sttModel: string
  ocrModel: string
}

export const cloudflareChatResponseSchema = z.object({
  text: z.string(),
  model: z.string(),
})
export type CloudflareChatResponse = z.infer<typeof cloudflareChatResponseSchema>

export const cloudflareTranscribeResponseSchema = z.object({
  sourceText: z.string(),
  translatedText: z.string(),
  model: z.string(),
})
export type CloudflareTranscribeResponse = z.infer<typeof cloudflareTranscribeResponseSchema>

export const cloudflareOcrResponseSchema = z.object({
  extractedText: z.string(),
  translatedText: z.string(),
  model: z.string(),
})
export type CloudflareOcrResponse = z.infer<typeof cloudflareOcrResponseSchema>

/** Koduje próbki mono 16 kHz Float32 do bajtów WAV PCM16 do wysyłki przez `/transcribe`. */
export function encodePcm16WavBytes(samples: Float32Array, sampleRate = 16000): Uint8Array<ArrayBuffer> {
  const dataBytes = samples.length * 2
  const buf = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buf)
  const writeAscii = (offset: number, str: string): void => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Uint8Array(buf)
}

/** Koduje próbki mono 16 kHz Float32 do base64 WAV PCM16 do wysyłki przez `/transcribe`. */
export function encodePcm16WavBase64(samples: Float32Array, sampleRate = 16000): string {
  const bytes = encodePcm16WavBytes(samples, sampleRate)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}
