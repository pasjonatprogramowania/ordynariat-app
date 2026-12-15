import { onMounted, ref } from 'vue'
import {
  assessModelCompatibility,
  type DeviceCompatibilityInput,
  type LocalModelMetadata,
  type ModelCompatibilityAssessment,
} from '@ordynariat/shared'

interface NavigatorDeviceInfo {
  deviceMemory?: number
  gpu?: {
    requestAdapter(): Promise<{ features: ReadonlySet<string> } | null>
  }
}

let cachedGpu: Promise<{ hasWebGpu: boolean; hasF16WebGpu: boolean }> | null = null

async function probeWebGpu(): Promise<{ hasWebGpu: boolean; hasF16WebGpu: boolean }> {
  if (typeof navigator === 'undefined') return { hasWebGpu: false, hasF16WebGpu: false }
  const nav = navigator as Navigator & NavigatorDeviceInfo
  if (!nav.gpu) return { hasWebGpu: false, hasF16WebGpu: false }
  try {
    const adapter = await nav.gpu.requestAdapter()
    if (!adapter) return { hasWebGpu: false, hasF16WebGpu: false }
    return { hasWebGpu: true, hasF16WebGpu: adapter.features.has('shader-f16') }
  } catch {
    return { hasWebGpu: false, hasF16WebGpu: false }
  }
}

function detectIsMobile(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(max-width: 767px)').matches || window.matchMedia('(pointer: coarse)').matches
}

/**
 * iPhone/iPad (#462): iPadOS podaje się jako Mac, więc rozpoznajemy go po ekranie dotykowym.
 */
export function isIosDevice(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
}

/**
 * Lekka ocena możliwości urządzenia (WebGPU, `deviceMemory`, telefon) bez blokowania startu widoku.
 */
export function useDeviceCapabilities() {
  const capabilities = ref<DeviceCompatibilityInput>({
    hasWebGpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
    hasF16WebGpu: false,
    deviceMemoryGb:
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & NavigatorDeviceInfo).deviceMemory
        : undefined,
    isMobile: detectIsMobile(),
    isIos: typeof navigator !== 'undefined' && isIosDevice(navigator),
  })

  onMounted(async () => {
    cachedGpu ??= probeWebGpu()
    const gpu = await cachedGpu
    capabilities.value = {
      ...capabilities.value,
      hasWebGpu: gpu.hasWebGpu,
      hasF16WebGpu: gpu.hasF16WebGpu,
    }
  })

  const assess = (
    model: Pick<LocalModelMetadata, 'estimatedRamMb' | 'recommendedBackend' | 'warningLevel'>,
  ): ModelCompatibilityAssessment => assessModelCompatibility(model, capabilities.value)

  return { capabilities, assess }
}
