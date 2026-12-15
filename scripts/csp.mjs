/**
 * CSP dla aplikacji web i Android (A-08).
 *
 * Caddy ustawia CSP nagłówkiem, ale WebView Androida ładuje pliki z asset
 * loadera i żadnego nagłówka nie dostaje. Dlatego build Vite wstrzykuje
 * `<meta http-equiv="Content-Security-Policy">` na miejsce znacznika
 * `CSP_MARKER` w `index.html`. W trybie dev meta nie powstaje: Vite używa
 * wtedy inline scriptów, eval i WebSocketu HMR (patrz
 * `docs/architecture/bezpieczenstwo.md` § 1.1).
 *
 * `connect-src` musi znać origin API, bo w APK PocketBase stoi pod innym
 * originem niż strona (`https://localhost`).
 */
import { loadEnv } from 'vite'

/** Znacznik w `index.html`; build zamienia go na meta CSP. */
export const CSP_MARKER = '<!-- __ORDYNARIAT_CSP__ -->'

/** Adres API używany przez dev-server, gdy nie ustawiono `VITE_PB_URL`. */
export const DEFAULT_DEV_API_URL = 'http://localhost:8090'

export const apiOrigin = (rawUrl) => {
  const value = (rawUrl ?? '').trim() || DEFAULT_DEV_API_URL
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('VITE_PB_URL musi być pełnym adresem http(s).')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('VITE_PB_URL musi używać protokołu http lub https.')
  }
  return url.origin
}

/** Origin lustra modeli z `VITE_MODEL_MIRROR_URL` (ADR-0098); pusta zmienna = brak zewnętrznego lustra. */
export const mirrorOrigin = (rawUrl) => {
  const value = (rawUrl ?? '').trim()
  if (!value) return ''
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('VITE_MODEL_MIRROR_URL musi być pełnym adresem http(s).')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('VITE_MODEL_MIRROR_URL musi używać protokołu http lub https.')
  }
  return url.origin
}

/** Pełna polityka CSP; bez JS `unsafe-eval` i bez `unsafe-inline` w script-src (ADR-0059: dopuszczone wyłącznie `wasm-unsafe-eval` oraz pobranie wag z HF na żądanie). */
export const buildCsp = (rawApiUrl, rawMirrorUrl = '') => {
  const origin = apiOrigin(rawApiUrl)
  const mirror = mirrorOrigin(rawMirrorUrl)
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${origin} https://*.tile.openstreetmap.org https://tile.openstreetmap.org`,
    `media-src 'self' blob: ${origin}`,
    "frame-src 'self' blob:",
    "font-src 'self'",
    `connect-src 'self' ${origin} https://huggingface.co https://*.hf.co https://openrouter.ai${mirror ? ` ${mirror}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self' blob:",
  ].join('; ')
}

/** Zamienia znacznik CSP w HTML na gotową meta tagę (tylko build). */
export const renderCspMeta = (html, rawApiUrl, rawMirrorUrl = '') => {
  if (!html.includes(CSP_MARKER)) {
    throw new Error(`Brak znacznika ${CSP_MARKER} w index.html.`)
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(rawApiUrl, rawMirrorUrl)}" />`
  return html.replace(CSP_MARKER, meta)
}

/** Weryfikuje gotowy HTML pakowany do APK. */
export const assertCspMeta = (html, rawApiUrl) => {
  const origin = apiOrigin(rawApiUrl)
  if (!/http-equiv="Content-Security-Policy"/i.test(html)) {
    throw new Error('Brak meta CSP w index.html.')
  }
  if (/(?<!wasm-)unsafe-eval/i.test(html)) {
    throw new Error('CSP zawiera unsafe-eval.')
  }
  const scriptSrc = html.match(/script-src[^;"]*/i)?.[0] ?? ''
  if (scriptSrc.includes('unsafe-inline')) {
    throw new Error('CSP zawiera unsafe-inline w script-src.')
  }
  if (!html.includes(`connect-src 'self' ${origin}`)) {
    throw new Error(`CSP nie dopuszcza origin API ${origin}.`)
  }
}

/** Plugin Vite: meta CSP tylko w buildzie, z originem API z env. */
export const cspPlugin = () => {
  let apiUrl = ''
  let mirrorUrl = ''
  return {
    name: 'ordynariat-csp',
    apply: 'build',
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir, '')
      apiUrl = process.env.VITE_PB_URL || env.VITE_PB_URL
      mirrorUrl = process.env.VITE_MODEL_MIRROR_URL || env.VITE_MODEL_MIRROR_URL || ''
    },
    transformIndexHtml(html) {
      return renderCspMeta(html, apiUrl, mirrorUrl)
    },
  }
}
