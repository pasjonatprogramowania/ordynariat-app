// Motyw przed pierwszym malowaniem (P-09) - ten sam kontrakt co
// src/app/plugins/earlyTheme.ts. Plik zewnętrzny, bo CSP w Caddy ma
// `script-src 'self'` (bez unsafe-inline); inline script był blokowany.
;(function () {
  var dark = false
  var big = false
  try {
    dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    var raw = localStorage.getItem('ordynariat:prefs')
    if (raw) {
      var prefs = JSON.parse(raw)
      if (typeof prefs.dark === 'boolean') dark = prefs.dark
      big = prefs.bigText === true
    }
  } catch {
    /* tryb prywatny / uszkodzony wpis - zostają wartości systemowe */
  }
  var root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.fontScale = big ? 'big' : 'normal'
  if (big) root.style.fontSize = '118%'
  root.style.backgroundColor = dark ? '#121212' : '#E6E6E6'
})()
