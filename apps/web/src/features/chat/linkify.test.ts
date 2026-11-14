import { describe, expect, it } from 'vitest'
import { isImageUrl, linkify } from './linkify'

describe('linkify', () => {
  it('zwraca tekst bez linków', () => {
    expect(linkify('hej')).toEqual([{ type: 'text', value: 'hej' }])
  })

  it('wydziela link http(s)', () => {
    const parts = linkify('zobacz https://example.com ok')
    expect(parts).toEqual([
      { type: 'text', value: 'zobacz ' },
      { type: 'link', value: 'https://example.com', href: 'https://example.com' },
      { type: 'text', value: ' ok' },
    ])
  })

  it('ucina końcową interpunkcję', () => {
    const parts = linkify('idź na https://example.com.')
    const link = parts.find((p) => p.type === 'link')
    expect(link && link.type === 'link' ? link.href : '').toBe('https://example.com')
  })

  it('zwraca pustą tablicę dla pustego tekstu', () => {
    expect(linkify('')).toEqual([])
  })
})

describe('isImageUrl', () => {
  it('rozpoznaje obrazy', () => {
    expect(isImageUrl('https://x/y.webp')).toBe(true)
    expect(isImageUrl('https://x/y.png?x=1')).toBe(true)
    expect(isImageUrl('https://x/y.pdf')).toBe(false)
  })
})
