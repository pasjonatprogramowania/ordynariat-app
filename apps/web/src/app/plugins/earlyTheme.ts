/**
 * Motyw i skala tekstu przed pierwszym renderem (P-09).
 *
 * Eliminuje białe mignięcie przy starcie w trybie ciemnym: zanim Vue się
 * zamontuje, `data-theme` i tło dokumentu są już ustawione. Czyta wyłącznie
 * `ordynariat:prefs` - zero żądań sieciowych. Uszkodzony wpis nie rzuca.
 */
import { themeBackground } from '@ordynariat/ui/quasar-brand'

const KEY = 'ordynariat:prefs'

const prefersDark = (): boolean => {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

const readPrefs = (): { dark: boolean; bigText: boolean } => {
  const fallback = { dark: prefersDark(), bigText: false }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as { dark?: unknown; bigText?: unknown }
    return {
      dark: typeof parsed.dark === 'boolean' ? parsed.dark : fallback.dark,
      bigText: parsed.bigText === true,
    }
  } catch {
    return fallback
  }
}

/** Ustawia motyw, tło i skalę tekstu na `<html>` - bez migotania. */
export const applyEarlyPrefs = (): void => {
  const prefs = readPrefs()
  const root = document.documentElement
  root.dataset.theme = prefs.dark ? 'dark' : 'light'
  root.dataset.fontScale = prefs.bigText ? 'big' : 'normal'
  root.style.fontSize = prefs.bigText ? '118%' : ''
  root.style.backgroundColor = themeBackground(prefs.dark)
}
