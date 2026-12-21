// ADR-0114: treść kodu QR / linku parowania odbiornika mszy z aplikacją nadawcy.
import { describe, expect, it } from 'vitest'
import { pairingFromParams, parseLiveMassPairing } from './liveMassPairing'

const STREAM = 'https://abc.trycloudflare.com/s/t0k/stream.mp3'
const DEEP_LINK = `https://app.example.org/msza?adres=${encodeURIComponent(STREAM)}`

describe('parseLiveMassPairing', () => {
  it('przyjmuje sam adres HTTPS strumienia', () => {
    expect(parseLiveMassPairing(`  ${STREAM}\n`)).toEqual({ source: 'address', address: STREAM })
  })

  it('przyjmuje link aplikacji /msza?adres=… (format z aplikacji nadawcy)', () => {
    expect(parseLiveMassPairing(DEEP_LINK)).toEqual({ source: 'address', address: STREAM })
  })

  it('przyjmuje link /msza?zrodlo=serwer', () => {
    expect(parseLiveMassPairing('https://app.example.org/msza?zrodlo=serwer')).toEqual({ source: 'server' })
  })

  it.each([
    '',
    '   ',
    'http://abc.trycloudflare.com/s/t0k/stream.mp3',
    'javascript:alert(1)',
    'https://',
    'ordynariat-obecnosc-abc123',
    'https://app.example.org/msza?adres=http%3A%2F%2Fevil.example.com%2Fa.mp3',
    'https://app.example.org/msza?adres=javascript%3Aalert(1)',
    'https://app.example.org/msza?adres=',
    'https://app.example.org/msza?zrodlo=inne',
    'https://app.example.org/msza',
  ])('odrzuca %j', (raw) => {
    expect(parseLiveMassPairing(raw)).toBeNull()
  })
})

describe('pairingFromParams', () => {
  it('bez parametrów parowania zwraca null (zwykłe wejście na /msza)', () => {
    expect(pairingFromParams(new URLSearchParams('foo=1'))).toBeNull()
  })

  it('rozpoznaje ?adres= i ?zrodlo=serwer', () => {
    expect(pairingFromParams(new URLSearchParams(`adres=${encodeURIComponent(STREAM)}`))).toEqual({
      source: 'address',
      address: STREAM,
    })
    expect(pairingFromParams(new URLSearchParams('zrodlo=serwer'))).toEqual({ source: 'server' })
  })

  it('błędne parametry parowania zwraca jako invalid', () => {
    expect(pairingFromParams(new URLSearchParams('adres=http://x.example.com'))).toBe('invalid')
    expect(pairingFromParams(new URLSearchParams('zrodlo=adres'))).toBe('invalid')
  })
})
