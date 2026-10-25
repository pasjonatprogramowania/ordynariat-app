/**
 * Atrapa `virtual:pwa-register` dla Vitest - plugin PWA działa tylko w buildzie.
 * Testy sprawdzają, czy rejestracja jest wołana, a nie sam Workbox.
 */
import { vi } from 'vitest'

export interface RegisterSWOptions {
  immediate?: boolean
  onNeedRefresh?: () => void
  onOfflineReady?: () => void
  onRegisteredSW?: (swUrl: string, registration?: ServiceWorkerRegistration) => void
  onRegisterError?: (error: unknown) => void
}

export type UpdateServiceWorker = (reloadPage?: boolean) => Promise<void>

export const registerSW = vi.fn((_options?: RegisterSWOptions): UpdateServiceWorker => {
  return vi.fn(async (_reloadPage?: boolean) => undefined)
})
