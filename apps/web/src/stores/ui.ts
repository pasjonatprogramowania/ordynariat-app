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

interface Prefs {
  dark: boolean
  bigText: boolean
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
      return { dark: prefersDark(), bigText: false, locale: 'pl', ...(JSON.parse(raw) as Partial<Prefs>) }
    }
  } catch {
    /* tryb prywatny - ustawienia tylko w pamięci */
  }
  return { dark: prefersDark(), bigText: false, locale: 'pl' }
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
          JSON.stringify({ dark: this.dark, bigText: this.bigText, locale: this.locale }),
        )
      } catch {
        /* ignore */
      }
    },
    /** Rozmiar bazowy dokumentu - duży tekst dla wszystkich elementów (F-20). */
    applyTextScale() {
      document.documentElement.style.fontSize = this.bigText ? '118%' : ''
    },
    /** Motyw + paleta marki - jedno wywołanie, żeby nic nie rozjechało się wizualnie. */
    applyTheme() {
      Dark.set(this.dark)
      applyBrand(this.dark)
    },
    toggleDark() {
      this.dark = !this.dark
      this.persist()
      this.applyTheme()
    },
    toggleBigText() {
      this.bigText = !this.bigText
      this.persist()
      this.applyTextScale()
    },
  },
})
