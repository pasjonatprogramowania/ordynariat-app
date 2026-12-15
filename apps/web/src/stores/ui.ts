/**
 * Preferencje interfejsu - motyw i rozmiar tekstu (F-20).
 *
 * Motyw obsługuje plugin `Dark` Quasara, a paleta marki przełącza się
 * przez zmienne CSS Quasara (`--q-primary` itd.), więc w trybie ciemnym
 * kolory są czytelne, a nie skopiowane z jasnego motywu.
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { Dark, setCssVar } from 'quasar'
import { ordinariatBrand, ordinariatDarkBrand, themeBackground } from '@ordynariat/ui/quasar-brand'

const KEY = 'ordynariat:prefs'

export const FONT_SCALES = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150] as const

/** Wysokość mapy w widoku „Mapy" jako % wysokości ekranu (#366). */
export const MAP_HEIGHT_MIN = 30
export const MAP_HEIGHT_MAX = 90
export const MAP_HEIGHT_DEFAULT = 60

/** Poza zakresem - przycinamy; cokolwiek nieliczbowego wraca do domyślnej. */
export const clampMapHeight = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MAP_HEIGHT_DEFAULT
  return Math.min(MAP_HEIGHT_MAX, Math.max(MAP_HEIGHT_MIN, value))
}

interface Prefs {
  dark: boolean
  fontScale: number
  locale: string
  mapHeight: number
}

/** Motyw systemowy - pierwsze uruchomienie nie zgaduje (F-20). */
const prefersDark = (): boolean => {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

const read = (): Prefs => {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Prefs> & { bigText?: boolean }
      const fontScale = typeof parsed.fontScale === 'number' ? parsed.fontScale : parsed.bigText ? 118 : 100
      return {
        dark: prefersDark(),
        fontScale,
        locale: 'pl',
        ...parsed,
        mapHeight: clampMapHeight(parsed.mapHeight),
      }
    }
  } catch {
    /* tryb prywatny - ustawienia tylko w pamięci */
  }
  return { dark: prefersDark(), fontScale: 100, locale: 'pl', mapHeight: MAP_HEIGHT_DEFAULT }
}

/** Przenosi paletę marki na zmienne CSS Quasara. */
const applyBrand = (dark: boolean): void => {
  const brand = dark ? ordinariatDarkBrand : ordinariatBrand
  for (const [name, value] of Object.entries(brand)) {
    if (typeof value === 'string') setCssVar(name, value)
  }
}

export const useUiStore = defineStore('ui', () => {
  const initial = read()
  const dark = ref(initial.dark)
  const fontScale = ref(initial.fontScale)
  const locale = ref(initial.locale)
  const mapHeight = ref(initial.mapHeight)

  function persist(): void {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          dark: dark.value,
          fontScale: fontScale.value,
          locale: locale.value,
          mapHeight: mapHeight.value,
        }),
      )
    } catch {
      /* ignore */
    }
  }

  /** Rozmiar bazowy dokumentu - wybór z listy (F-20). */
  function applyTextScale(): void {
    document.documentElement.style.fontSize = fontScale.value === 100 ? '' : `${fontScale.value}%`
  }

  /** Motyw + paleta marki - jedno wywołanie, żeby nic nie rozjechało się wizualnie. */
  function applyTheme(): void {
    Dark.set(dark.value)
    applyBrand(dark.value)
    // `data-theme` steruje tłem `body` z reguły w index.html; bez tej linii
    // po powrocie z ciemnego motywu tło zostaje czarne do odświeżenia.
    document.documentElement.dataset.theme = dark.value ? 'dark' : 'light'
    document.documentElement.style.backgroundColor = themeBackground(dark.value)
  }

  function toggleDark(): void {
    dark.value = !dark.value
    persist()
    applyTheme()
  }

  function setFontScale(value: number): void {
    fontScale.value = value
    persist()
    applyTextScale()
  }

  /** Wysokość mapy - przycinana do zakresu i zapisywana w tych samych prefs (#366). */
  function setMapHeight(value: number): void {
    mapHeight.value = clampMapHeight(value)
    persist()
  }

  return {
    dark,
    fontScale,
    locale,
    mapHeight,
    persist,
    applyTextScale,
    applyTheme,
    toggleDark,
    setFontScale,
    setMapHeight,
  }
})
