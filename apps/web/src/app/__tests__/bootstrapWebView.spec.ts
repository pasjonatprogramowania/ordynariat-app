/**
 * Wariant C z ADR-0039 (issue #307): stary WebView w Cordovie dostaje
 * nieblokujący komunikat zamiast cichej awarii + boot woła ui.applyTheme().
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MIN_SUPPORTED_CHROME,
  UNSUPPORTED_WEBVIEW_TESTID,
  isUnsupportedWebView,
  maybeShowUnsupportedWebViewBanner,
  parseChromeVersion,
} from '../../bootstrap'

const BOOTSTRAP_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bootstrap.ts')

const UA_OLD =
  'Mozilla/5.0 (Linux; Android 10; SM-A205FN) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/100.0.4896.127 Mobile Safari/537.36'
const UA_FLOOR =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/121.0.6167.101 Mobile Safari/537.36'
const UA_NEW =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/126.0.6478.122 Mobile Safari/537.36'
const UA_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:123.0) Gecko/123.0 Firefox/123.0'

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('parseChromeVersion', () => {
  it('wyciąga wersję major z Chrome/NNN', () => {
    expect(parseChromeVersion(UA_OLD)).toBe(100)
    expect(parseChromeVersion(UA_NEW)).toBe(126)
  })

  it('zwraca null, gdy brak Chrome/NNN (Firefox, pusty UA)', () => {
    expect(parseChromeVersion(UA_FIREFOX)).toBeNull()
    expect(parseChromeVersion('')).toBeNull()
    expect(parseChromeVersion('Mozilla/5.0 Safari/537.36')).toBeNull()
  })
})

describe('isUnsupportedWebView', () => {
  it('floor Quasara to Chrome 121 (ADR-0039)', () => {
    expect(MIN_SUPPORTED_CHROME).toBe(121)
    expect(isUnsupportedWebView(UA_FLOOR, true)).toBe(false)
    expect(isUnsupportedWebView(UA_OLD, true)).toBe(true)
    expect(isUnsupportedWebView(UA_NEW, true)).toBe(false)
  })

  it('poza Cordovą nigdy nie zgłasza (desktop, zwykła przeglądarka)', () => {
    expect(isUnsupportedWebView(UA_OLD, false)).toBe(false)
    expect(isUnsupportedWebView(UA_NEW, false)).toBe(false)
  })

  it('brak wersji w UA to brak ostrzeżenia (nie blokujemy na wszelki wypadek)', () => {
    expect(isUnsupportedWebView(UA_FIREFOX, true)).toBe(false)
    expect(isUnsupportedWebView('', true)).toBe(false)
  })
})

describe('maybeShowUnsupportedWebViewBanner', () => {
  it('w Cordovie ze starym WebView pokazuje nieblokujący banner po polsku', () => {
    const shown = maybeShowUnsupportedWebViewBanner(UA_OLD, true)

    expect(shown).toBe(true)
    const banner = document.querySelector(`[data-testid="${UNSUPPORTED_WEBVIEW_TESTID}"]`)
    expect(banner).not.toBeNull()
    expect(banner?.getAttribute('role')).toBe('status')
    expect(banner?.textContent).toMatch(/nieobsługiwana/i)
  })

  it('nie dokłada drugiego bannera przy kolejnym wołaniu', () => {
    maybeShowUnsupportedWebViewBanner(UA_OLD, true)
    maybeShowUnsupportedWebViewBanner(UA_OLD, true)

    expect(document.querySelectorAll(`[data-testid="${UNSUPPORTED_WEBVIEW_TESTID}"]`)).toHaveLength(1)
  })

  it('nie pokazuje bannera przy nowym WebView ani poza Cordovą', () => {
    expect(maybeShowUnsupportedWebViewBanner(UA_NEW, true)).toBe(false)
    expect(maybeShowUnsupportedWebViewBanner(UA_OLD, false)).toBe(false)
    expect(maybeShowUnsupportedWebViewBanner(UA_FIREFOX, true)).toBe(false)
    expect(document.querySelector(`[data-testid="${UNSUPPORTED_WEBVIEW_TESTID}"]`)).toBeNull()
  })
})

describe('boot stosuje pełny motyw (issue #307)', () => {
  it('bootstrap woła ui.applyTheme() zamiast samego Dark.set', () => {
    const src = readFileSync(BOOTSTRAP_PATH, 'utf8')
    expect(src).toContain('ui.applyTheme()')
    expect(src).not.toContain('Dark.set(ui.dark)')
  })
})
