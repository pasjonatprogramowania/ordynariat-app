import { describe, expect, it } from 'vitest'
import { decideAssistantFallback, localAssistantFallbackReason } from './assistantFallback'
import { assistantLocalModel } from './localModels'

const device = (overrides: Partial<Parameters<typeof localAssistantFallbackReason>[1]> = {}) => ({
  hasWebGpu: true,
  hasF16WebGpu: true,
  deviceMemoryGb: 16,
  isMobile: false,
  ...overrides,
})

describe('fallback inferencji asystenta do Cloudflare Workers AI (ADR-0099)', () => {
  it('lokalny model działa i mieści się w pamięci → zostaje lokalny', () => {
    const decision = decideAssistantFallback({
      model: assistantLocalModel('standard'),
      device: device(),
      cloudflareEnabled: true,
      isAuthenticated: true,
      isOnline: true,
    })
    expect(decision).toEqual({ provider: 'local', reason: null, notice: null })
  })

  it('low-memory z guarda lokalnego modelu → chmura, gdy Cloudflare jest włączone', () => {
    const decision = decideAssistantFallback({
      model: assistantLocalModel('large'),
      device: device({ deviceMemoryGb: 4 }),
      cloudflareEnabled: true,
      isAuthenticated: true,
      isOnline: true,
    })
    expect(decision).toEqual({ provider: 'cloudflare', reason: 'low-memory', notice: null })
  })

  it('brak WebGPU (wymagane przez model) → chmura', () => {
    const decision = decideAssistantFallback({
      model: assistantLocalModel('medium'),
      device: device({ hasWebGpu: false, hasF16WebGpu: false }),
      cloudflareEnabled: true,
      isAuthenticated: true,
      isOnline: true,
    })
    expect(decision).toEqual({ provider: 'cloudflare', reason: 'no-webgpu', notice: null })

    const small = decideAssistantFallback({
      model: assistantLocalModel('small'),
      device: device({ hasF16WebGpu: false }),
      cloudflareEnabled: true,
      isAuthenticated: true,
      isOnline: true,
    })
    expect(small).toEqual({ provider: 'cloudflare', reason: 'no-webgpu', notice: null })
  })

  it('chmura wyłączona w ustawieniach admina → komunikat, bez wysyłki do chmury', () => {
    const decision = decideAssistantFallback({
      model: assistantLocalModel('large'),
      device: device({ deviceMemoryGb: 4 }),
      cloudflareEnabled: false,
      isAuthenticated: true,
      isOnline: true,
    })
    expect(decision).toEqual({
      provider: 'local',
      reason: 'low-memory',
      notice: 'cloudflare-disabled',
    })
  })

  it('brak sieci lub logowania nie kieruje do chmury i zwraca odpowiedni komunikat', () => {
    const offline = decideAssistantFallback({
      model: assistantLocalModel('large'),
      device: device({ deviceMemoryGb: 4 }),
      cloudflareEnabled: true,
      isAuthenticated: true,
      isOnline: false,
    })
    expect(offline.notice).toBe('cloudflare-offline')
    expect(offline.provider).toBe('local')

    const guest = decideAssistantFallback({
      model: assistantLocalModel('large'),
      device: device({ deviceMemoryGb: 4 }),
      cloudflareEnabled: true,
      isAuthenticated: false,
      isOnline: true,
    })
    expect(guest.notice).toBe('cloudflare-login')
    expect(guest.provider).toBe('local')
  })
})
