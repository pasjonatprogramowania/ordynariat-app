/**
 * Parowanie odbiornika mszy z aplikacją nadawcy (ADR-0114). Kod QR albo link
 * zawiera sam adres HTTPS strumienia, `…/msza?adres=<URL HTTPS>` albo
 * `…/msza?zrodlo=serwer`. Wszystko inne jest odrzucane, żeby błędny kod nie
 * nadpisał zapamiętanego adresu.
 */
export type LiveMassPairing = { source: 'address'; address: string } | { source: 'server' }

function httpsAddress(value: string): LiveMassPairing | null {
  const address = value.trim()
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && url.hostname ? { source: 'address', address } : null
  } catch {
    return null
  }
}

/** Parametry linku parowania; `null`, gdy link ich nie zawiera, `'invalid'`, gdy są błędne. */
export function pairingFromParams(params: URLSearchParams): LiveMassPairing | 'invalid' | null {
  const address = params.get('adres')
  if (address !== null) return httpsAddress(address) ?? 'invalid'
  const source = params.get('zrodlo')
  if (source !== null) return source === 'serwer' ? { source: 'server' } : 'invalid'
  return null
}

/** Treść zeskanowanego kodu QR; `null` dla kodu, który nie paruje odbiornika. */
export function parseLiveMassPairing(raw: string): LiveMassPairing | null {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const fromParams = pairingFromParams(url.searchParams)
  if (fromParams === 'invalid') return null
  if (fromParams) return fromParams
  // Link do samej strony mszy nie jest adresem strumienia.
  if (url.pathname.replace(/\/+$/, '').endsWith('/msza')) return null
  return httpsAddress(text)
}
