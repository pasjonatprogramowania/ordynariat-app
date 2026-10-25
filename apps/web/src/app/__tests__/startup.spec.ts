import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const INDEX_HTML = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'index.html')
const html = readFileSync(INDEX_HTML, 'utf8')

describe('krytyczna ścieżka index.html (P-09)', () => {
  it('nie ładuje arkuszy stylów z domen zewnętrznych', () => {
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"[^>]+href="https?:/)
  })

  it('nie ma blokującego skryptu zewnętrznego', () => {
    const external = [...html.matchAll(/<script\b[^>]*\bsrc="[^"]+"[^>]*>/g)].map((match) => match[0])

    for (const tag of external) {
      expect(tag).toMatch(/type="module"|defer/)
    }
  })

  it('preloaduje tylko lokalne fonty', () => {
    const preloads = [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map((match) => match[0])

    expect(preloads.length).toBeGreaterThan(0)
    for (const tag of preloads) expect(tag).toMatch(/href="\/fonts\/poppins-/)
  })
})
