/**
 * Preferencje interfejsu - motyw i rozmiar tekstu (F-20).
 *
 * Motyw obsługuje plugin `Dark` Quasara, a paleta marki przełącza się
 * przez zmienne CSS Quasara (`--q-primary` itd.), więc w trybie ciemnym
 * kolory są czytelne, a nie skopiowane z jasnego motywu.
 */
import { defineStore } from 'pinia'
import { Dark, setCssVar } from 'quasar'
import { ordinariatBrand, ordinariatDarkBrand } from '@ordynariat/ui/quasar-brand'

const KEY = 'ordynariat:prefs'

export const FONT_SCALES = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150] as const

interface Prefs {
  dark: boolean
  fontScale: number
  locale: string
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
      return { dark: prefersDark(), fontScale, locale: 'pl', ...parsed }
    }
  } catch {
    /* tryb prywatny - ustawienia tylko w pamięci */
  }
  return { dark: prefersDark(), fontScale: 100, locale: 'pl' }
}

/** Przenosi paletę marki na zmienne CSS Quasara. */
const applyBrand = (dark: boolean): void => {
  const brand = dark ? ordinariatDarkBrand : ordinariatBrand
  for (const [name, value] of Object.entries(brand)) {
    if (typeof value === 'string') setCssVar(name, value)
  }
}

export const useUiStore = defineStore('ui', {
  state: () => read(),
  actions: {
    persist() {
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify({ dark: this.dark, fontScale: this.fontScale, locale: this.locale }),
        )
      } catch {
        /* ignore */
      }
    },
    /** Rozmiar bazowy dokumentu - wybór z listy (F-20). */
    applyTextScale() {
      document.documentElement.style.fontSize = this.fontScale === 100 ? '' : `${this.fontScale}%`
    },
    /** Motyw + paleta marki - jedno wywołanie, żeby nic nie rozjechało się wizualnie. */
    applyTheme() {
      Dark.set(this.dark)
      applyBrand(this.dark)
      // `data-theme` steruje tłem `body` z reguły w index.html; bez tej linii
      // po powrocie z ciemnego motywu tło zostaje czarne do odświeżenia.
      document.documentElement.dataset.theme = this.dark ? 'dark' : 'light'
      document.documentElement.style.backgroundColor = this.dark ? '#121212' : '#D2D1CB'
    },
    toggleDark() {
      this.dark = !this.dark
      this.persist()
      this.applyTheme()
    },
    setFontScale(value: number) {
      this.fontScale = value
      this.persist()
      this.applyTextScale()
    },
  },
})
