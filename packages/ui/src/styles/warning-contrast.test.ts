import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Czyta plik z packages/ui, z katalogu repo albo z packages/ui (testy działają z obu miejsc). */
const readUi = (relative: string): string => {
  const path = [resolve(process.cwd(), relative), resolve(process.cwd(), 'packages/ui', relative)].find(
    (candidate) => existsSync(candidate),
  )
  if (!path) throw new Error(`Brak pliku ${relative}`)
  return readFileSync(path, 'utf8')
}

/** Jasność względna WCAG 2.x dla koloru #rrggbb. */
const luminance = (hex: string): number => {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(hex.slice(1 + offset, 3 + offset), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Kontrast WCAG 2.x między dwoma kolorami #rrggbb (od 1 do 21). */
const contrast = (first: string, second: string): number => {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

/** Deklaracja z reguły o dokładnym selektorze, np. `body.body--light .bg-warning`. */
const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
}

/** Wartość właściwości: #rrggbb albo wyrażenie var(--token) w niezmienionej postaci. */
const colorOf = (body: string, property: string): string =>
  body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*(#[0-9a-fA-F]{6}|var\\(--[\\w-]+\\))`))?.[1] ?? ''

/** Wartość hex tokenu CSS zdefiniowanego w pliku, np. `--q-on-warning: #ffffff`. */
const tokenHex = (css: string, token: string): string =>
  css.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? ''

describe('tekst na bg-warning (issue #446)', () => {
  const surfaces = readUi('src/styles/quasar-surfaces.css')
  const brand = readUi('src/quasar-brand.ts')
  // Jasna paleta to blok `ordinariatBrand`, przed `ordinariatDarkBrand` (tam #D8B96A).
  const lightBrand = brand.slice(
    brand.indexOf('export const ordinariatBrand'),
    brand.indexOf('export const ordinariatDarkBrand'),
  )
  const warningLight = lightBrand.match(/warning:\s*'(#[0-9a-fA-F]{6})'/)?.[1] ?? ''

  it('w jasnym motywie tekst na ostrzeżeniu ma co najmniej 4,5:1 (WCAG AA)', () => {
    const rule = ruleBody(surfaces, 'body.body--light .bg-warning')
    const declared = colorOf(rule, 'color')
    const token = declared.match(/^var\((--[\w-]+)\)$/)?.[1] ?? ''
    const text = token ? tokenHex(surfaces, token) : declared

    expect(declared, 'brak reguły body.body--light .bg-warning z kolorem tekstu').not.toBe('')
    expect(rule, 'bez !important kolor przegrywa z text-dark na tym samym elemencie').toMatch(
      /color:[^;]*!important/,
    )
    expect(text, `brak wartości hex dla ${token || 'koloru tekstu'}`).not.toBe('')
    expect(warningLight).not.toBe('')
    expect(contrast(text, warningLight)).toBeGreaterThanOrEqual(4.5)
  })

  it('tekst na ostrzeżeniu nie jest czystą bielą (DESIGN.md: No-Pure-White Rule)', () => {
    const declared = colorOf(ruleBody(surfaces, 'body.body--light .bg-warning'), 'color')
    const token = declared.match(/^var\((--[\w-]+)\)$/)?.[1] ?? ''
    const text = token ? tokenHex(surfaces, token) : declared

    expect(text.toLowerCase()).not.toBe('#ffffff')
  })

  it('w ciemnym motywie tekst na ostrzeżeniu nadal ma co najmniej 4,5:1', () => {
    const body = ruleBody(surfaces, 'body.body--dark .bg-warning')
    const text = colorOf(body, 'color')
    const background = colorOf(body, 'background-color')

    expect(text).not.toBe('')
    expect(background).not.toBe('')
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5)
  })
})
