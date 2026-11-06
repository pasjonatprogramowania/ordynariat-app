// Test transformacji index.html dla Cordova: pod file:// ścieżki absolutne
// wskazują na system plików, a nie na katalog aplikacji.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toCordovaIndex } from '../../../scripts/build-mobile.mjs'

test('zamienia absolutne ścieżki zasobów na względne', () => {
  const html = [
    '<!doctype html><html><head>',
    '<link rel="icon" href="/icons/icon-192.png" />',
    '<script src="/early-theme.js" defer></script>',
    '</head><body>',
    '<script type="module" src="./assets/app.js"></script>',
    '</body></html>',
  ].join('')

  const out = toCordovaIndex(html)

  assert.match(out, /href="\.\/icons\/icon-192\.png"/)
  assert.match(out, /src="\.\/early-theme\.js"/)
  assert.match(out, /src="\.\/assets\/app\.js"/)
})

test('nie zmienia adresów http(s) ani protokołu względnego', () => {
  const html =
    '<a href="https://example.com/x">x</a><a href="//cdn.example.com/x">y</a><img src="data:image/png;base64,AA" />'

  const out = toCordovaIndex(html)

  assert.match(out, /href="https:\/\/example\.com\/x"/)
  assert.match(out, /href="\/\/cdn\.example\.com\/x"/)
  assert.match(out, /src="data:image\/png;base64,AA"/)
})

test('dodaje cordova.js dokładnie raz', () => {
  const html = '<html><body><main>app</main></body></html>'

  const once = toCordovaIndex(html)
  const twice = toCordovaIndex(once)

  assert.equal((once.match(/src="cordova\.js"/g) ?? []).length, 1)
  assert.equal((twice.match(/src="cordova\.js"/g) ?? []).length, 1)
})
