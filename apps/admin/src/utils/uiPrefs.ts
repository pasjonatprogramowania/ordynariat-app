/**
 * Preferencje panelu organizatora: motyw i rozmiar tekstu.
 * Skala jest wspólna z aplikacją pielgrzyma (50–150%, co 10%).
 */
import { Dark, setCssVar } from 'quasar'
import { ordinariatBrand, ordinariatDarkBrand } from '@ordynariat/ui'

export const ADMIN_PREFS_KEY = 'ordynariat-admin:prefs'
export const FONT_SCALES = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150] as const

export interface AdminPrefs {
  dark: boolean
  fontScale: number
}

/** Stare wartości (100/112/125/137) mapują się na najbliższą nową. */
export const normalizeFontScale = (value: number): number =>
  FONT_SCALES.reduce(
    (best, scale) => (Math.abs(scale - value) < Math.abs(best - value) ? scale : best),
    100,
  )

export const readAdminPrefs = (): AdminPrefs | null => {
  try {
    const raw = localStorage.getItem(ADMIN_PREFS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { dark?: unknown; fontScale?: unknown }
    return {
      dark: parsed.dark === true,
      fontScale: typeof parsed.fontScale === 'number' ? normalizeFontScale(parsed.fontScale) : 100,
    }
  } catch {
    return null
  }
}

export const persistAdminPrefs = (prefs: AdminPrefs): void => {
  try {
    localStorage.setItem(ADMIN_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* tryb prywatny - ustawienia tylko w pamięci */
  }
}

export const applyAdminTheme = (dark: boolean): void => {
  Dark.set(dark)
  const brand = dark ? ordinariatDarkBrand : ordinariatBrand
  for (const [name, value] of Object.entries(brand)) {
    if (typeof value === 'string') setCssVar(name, value)
  }
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.style.backgroundColor = dark ? '#121212' : '#D2D1CB'
}

export const applyAdminTextScale = (fontScale: number): void => {
  document.documentElement.style.fontSize = fontScale === 100 ? '' : `${fontScale}%`
}
