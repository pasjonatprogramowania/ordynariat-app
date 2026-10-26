/**
 * Helpery offline dla E2E (T-11).
 *
 * Serwery testowe ani `sleep` nie są tu potrzebne — przełączanie sieci
 * robi kontekst przeglądarki, a na service workera czekamy warunkiem.
 */
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

/** Czeka, aż service worker przejmie kontrolę (bez `sleep`). */
export const waitForServiceWorker = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30000,
  })
  await expect(page.getByTestId('network-status-bar'))
    .toBeHidden({ timeout: 15000 })
    .catch(() => undefined)
}

/** Przełącza kontekst w tryb offline. */
export const goOffline = async (page: Page): Promise<void> => {
  await page.context().setOffline(true)
}

/** Wraca do sieci. */
export const goOnline = async (page: Page): Promise<void> => {
  await page.context().setOffline(false)
}
