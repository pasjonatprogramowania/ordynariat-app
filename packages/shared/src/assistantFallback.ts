/**
 * Wybór inferencji asystenta: lokalny model, a gdy jest niedostępny lub za słaby — chmura (ADR-0098).
 * Zero zależności od Vue; decyzja jest czysta, żeby dała się testować bez przeglądarki.
 */
import {
  assessModelCompatibility,
  isLocalModelSupported,
  type DeviceCompatibilityInput,
  type LocalTextModel,
} from './localModels.js'

export type AssistantFallbackReason = 'low-memory' | 'no-webgpu'
export type AssistantFallbackNotice = 'cloudflare-disabled' | 'cloudflare-offline' | 'cloudflare-login'

export interface AssistantFallbackInput {
  model: Pick<LocalTextModel, 'estimatedRamMb' | 'recommendedBackend' | 'warningLevel' | 'requiresF16WebGpu'>
  device: DeviceCompatibilityInput
  /** Cloudflare włączone w ustawieniach admina i skonfigurowane po stronie serwera. */
  cloudflareEnabled: boolean
  isAuthenticated: boolean
  isOnline: boolean
}

export interface AssistantFallbackDecision {
  provider: 'local' | 'cloudflare'
  reason: AssistantFallbackReason | null
  notice: AssistantFallbackNotice | null
}

/** Powód, dla którego lokalny model jest za słaby/niedostępny; `null` = lokalny jest w porządku. */
export function localAssistantFallbackReason(
  model: AssistantFallbackInput['model'],
  device: DeviceCompatibilityInput,
): AssistantFallbackReason | null {
  if (!isLocalModelSupported(model, device)) return 'no-webgpu'
  const { reasons } = assessModelCompatibility(model, device)
  if (reasons.includes('low-memory')) return 'low-memory'
  if (reasons.includes('no-webgpu')) return 'no-webgpu'
  return null
}

/**
 * Fallback tylko gdy lokalny model jest niedostępny/za słaby. Bez sieci, logowania lub przy
 * wyłączonej chmurze w panelu admina zostajemy lokalnie i zwracamy powód dla UI.
 */
export function decideAssistantFallback(input: AssistantFallbackInput): AssistantFallbackDecision {
  const reason = localAssistantFallbackReason(input.model, input.device)
  if (!reason) return { provider: 'local', reason: null, notice: null }
  if (!input.cloudflareEnabled) return { provider: 'local', reason, notice: 'cloudflare-disabled' }
  if (!input.isOnline) return { provider: 'local', reason, notice: 'cloudflare-offline' }
  if (!input.isAuthenticated) return { provider: 'local', reason, notice: 'cloudflare-login' }
  return { provider: 'cloudflare', reason, notice: null }
}
