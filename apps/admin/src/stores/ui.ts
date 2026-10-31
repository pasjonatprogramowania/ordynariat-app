/**
 * Preferencje panelu organizatora - motyw i rozmiar tekstu (jak w aplikacji pielgrzyma).
 */
import { defineStore } from 'pinia'
import { Dark, setCssVar } from 'quasar'
import { ordinariatBrand, ordinariatDarkBrand } from '@ordynariat/ui'

const KEY = 'ordynariat:admin:prefs'

export const FONT_SCALES = [100, 112, 125, 137] as const

interface Prefs {
  dark: boolean
  fontScale: number
}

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
      return { dark: prefersDark(), fontScale, ...parsed }
    }
  } catch {
    /* tryb prywatny */
  }
  return { dark: prefersDark(), fontScale: 100 }
}

const applyBrand = (dark: boolean): void => {
  const brand = dark ? ordinariatDarkBrand : ordinariatBrand
  for (const [name, value] of Object.entries(brand)) {
    if (typeof value === 'string') setCssVar(name, value)
  }
}

export const useAdminUiStore = defineStore('adminUi', {
  state: () => read(),
  actions: {
    persist() {
      try {
        localStorage.setItem(KEY, JSON.stringify({ dark: this.dark, fontScale: this.fontScale }))
      } catch {
        /* ignore */
      }
    },
    applyTextScale() {
      document.documentElement.style.fontSize = this.fontScale === 100 ? '' : `${this.fontScale}%`
    },
    applyTheme() {
      Dark.set(this.dark)
      applyBrand(this.dark)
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
