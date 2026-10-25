import { describe, expect, it } from 'vitest'
import { sanitizeRichText } from '../sanitizeHtml.js'
import { escapeHtml } from '../escapeText.js'

const payloads = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '<a href="javascript:alert(1)">x</a>',
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<iframe src="https://example.com"></iframe>',
  '<style>body{display:none}</style>',
  '<p title="x" onclick="alert(1)">x</p>',
]

describe('sanitizeRichText', () => {
  it('neutralizuje osiem ładunków XSS', () => {
    for (const payload of payloads) {
      const output = sanitizeRichText(payload)
      expect(output).not.toMatch(/<script/i)
      expect(output).not.toMatch(/on\w+\s*=/i)
      expect(output).not.toMatch(/<iframe/i)
      expect(output).not.toMatch(/<style/i)
      expect(output).not.toMatch(/javascript:/i)
      expect(output).not.toMatch(/data:text\/html/i)
    }
  })

  it('nie niszczy poprawnej treści', () => {
    const output = sanitizeRichText(
      '<p>Opis <strong>pielgrzymki</strong></p><ul><li>punkt</li></ul><a href="https://example.com">link</a>',
    )
    expect(output).toContain('<strong>pielgrzymki</strong>')
    expect(output).toContain('<li>punkt</li>')
    expect(output).toContain('href="https://example.com"')
    expect(output).toContain('rel="noopener noreferrer"')
  })

  it('dla pustej wartości zwraca pusty string', () => {
    expect(sanitizeRichText('')).toBe('')
    expect(sanitizeRichText(null)).toBe('')
  })
})

describe('escapeHtml', () => {
  it('zamienia znaki specjalne', () => {
    expect(escapeHtml('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;')
  })

  it('nie podwaja encji już zaszyfrowanych', () => {
    expect(escapeHtml('&amp;')).toBe('&amp;amp;')
  })

  it('obsługuje null i pusty string', () => {
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml('')).toBe('')
  })
})
