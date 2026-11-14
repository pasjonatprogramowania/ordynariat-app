import { describe, expect, it } from 'vitest'
import { isWebmName, isWebpName } from './media'

describe('media helpers', () => {
  it('rozpoznaje pliki webp po nazwie', () => {
    expect(isWebpName('foto.webp')).toBe(true)
    expect(isWebpName('FOTO.WEBP')).toBe(true)
    expect(isWebpName('foto.png')).toBe(false)
  })

  it('rozpoznaje pliki webm po nazwie', () => {
    expect(isWebmName('nagranie.webm')).toBe(true)
    expect(isWebmName('WIDEO.WEBM')).toBe(true)
    expect(isWebmName('nagranie.mp3')).toBe(false)
  })
})
