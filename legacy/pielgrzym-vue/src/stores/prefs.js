// Preferencje UI (motyw, duży tekst) — trwałe w localStorage, stosowane na starcie.
import { defineStore } from 'pinia'

const KEY = 'pielgrzym:prefs'

export const usePrefsStore = defineStore('prefs', {
  state: () => {
    try {
      return { theme: 'light', bigText: false, ...JSON.parse(localStorage.getItem(KEY)) }
    } catch {
      return { theme: 'light', bigText: false }
    }
  },
  actions: {
    apply() {
      document.documentElement.dataset.theme = this.theme
      document.body.classList.toggle('big-text', this.bigText)
      try {
        localStorage.setItem(KEY, JSON.stringify({ theme: this.theme, bigText: this.bigText }))
      } catch {
        /* ignore */
      }
    },
    toggleTheme() {
      this.theme = this.theme === 'light' ? 'dark' : 'light'
      this.apply()
    },
    toggleBigText() {
      this.bigText = !this.bigText
      this.apply()
    },
  },
})
