// Motyw ustawiany przed pierwszym malowaniem (CSP pozwala tylko na skrypty z plików).
// Zapamiętany wybór wygrywa z ustawieniem systemu - jak w aplikacji webowej.
;(() => {
  let saved = null
  try {
    saved = localStorage.getItem('ordynariat.broadcaster.theme')
  } catch {
    // Brak dostępu do localStorage: zostaje ustawienie systemu.
  }
  const dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
})()
