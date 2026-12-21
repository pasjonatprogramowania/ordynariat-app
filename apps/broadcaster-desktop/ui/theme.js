// Motyw jak w aplikacji webowej, ustawiany przed pierwszym malowaniem (CSP pozwala tylko
// na skrypty z plików). Zapamiętany wybór wygrywa z ustawieniem systemu.
;(() => {
  const KEY = 'ordynariat.broadcaster.theme'
  const root = document.documentElement
  let saved = null
  try {
    saved = localStorage.getItem(KEY)
  } catch {
    // Brak dostępu do localStorage: zostaje ustawienie systemu.
  }
  const dark =
    saved === 'dark' || saved === 'light'
      ? saved === 'dark'
      : window.matchMedia('(prefers-color-scheme: dark)').matches
  root.dataset.theme = dark ? 'dark' : 'light'

  /** Przełącza motyw i zapamiętuje wybór na tym komputerze; zwraca nowy motyw. */
  window.toggleBroadcasterTheme = () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark'
    root.dataset.theme = next
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // Brak zapisu nie blokuje zmiany motywu w tej sesji.
    }
    return next
  }
})()
