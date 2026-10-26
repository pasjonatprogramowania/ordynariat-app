/**
 * Skan axe-core w E2E (T-12). Fail przy `serious`/`critical`;
 * `moderate`/`minor` to ostrzeżenia, żeby bramka nie stała się hałaśliwa.
 */
import type { Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import type { AxeResults } from 'axe-core'

/** Skanuje widok po ustabilizowaniu (wywoływacz czeka na widoczny element). */
export const scanPage = async (page: Page, options?: { theme?: 'light' | 'dark' }): Promise<AxeResults> => {
  if (options?.theme) await setTheme(page, options.theme)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
}

/** Rzuca przy naruszeniach `serious`/`critical`, resztę wypisuje jako ostrzeżenia. */
export const expectNoSeriousViolations = (results: AxeResults): void => {
  const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const warnings = results.violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical')
  for (const warning of warnings) {
    process.stderr.write(
      `[axe] ${warning.impact ?? 'minor'}: ${warning.id} - ${warning.nodes.length} węzłów (${warning.helpUrl})\n`,
    )
  }
  if (blocking.length > 0) {
    const details = blocking
      .map(
        (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')} — ${v.helpUrl}`,
      )
      .join('\n')
    throw new Error(`Naruszenia dostępności (serious/critical):\n${details}`)
  }
}

/**
 * Motyw bez selektorów: preferencje czyta store `ui` z localStorage
 * (`ordynariat:prefs`), więc wystarczy zapis + przeładowanie.
 */
export const setTheme = async (page: Page, theme: 'light' | 'dark'): Promise<void> => {
  await page.addInitScript((dark: boolean) => {
    try {
      const raw = localStorage.getItem('ordynariat:prefs')
      const prefs = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      localStorage.setItem('ordynariat:prefs', JSON.stringify({ ...prefs, dark }))
    } catch {
      /* tryb prywatny — pomijamy */
    }
  }, theme === 'dark')
  await page.reload()
}
