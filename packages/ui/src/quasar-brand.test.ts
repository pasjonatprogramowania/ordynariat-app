import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ordinariatBrand,
  ordinariatDarkBrand,
  ordinariatDialogOptions,
  ordinariatNotifyOptions,
  themeBackground,
} from './quasar-brand.js'

describe('paleta marki', () => {
  it('używa kolorów z niezmienników designu (AGENTS.md § 8.3)', () => {
    expect(ordinariatBrand?.primary).toBe('#34474D')
    expect(ordinariatBrand?.secondary).toBe('#1A1A00')
    expect(ordinariatBrand?.background).toBe('#D2D1CB')
    expect(ordinariatBrand?.surface).toBe('#D9D8D2')
    expect(ordinariatBrand?.positive).toBeTruthy()
    expect(ordinariatBrand?.negative).toBeTruthy()
    expect(ordinariatBrand?.info).toBeTruthy()
    expect(ordinariatBrand?.warning).toBeTruthy()
  })

  it('motyw ciemny różni się od jasnego (nie jest kopią 1:1)', () => {
    const keys = Object.keys(ordinariatBrand ?? {}) as (keyof NonNullable<typeof ordinariatBrand>)[]

    for (const key of keys) {
      expect(ordinariatDarkBrand?.[key]).not.toBe(ordinariatBrand?.[key])
    }
  })

  it('tło dokumentu pochodzi z palety marki (jedno źródło)', () => {
    expect(themeBackground(false)).toBe(ordinariatBrand.background)
    expect(themeBackground(true)).toBe(ordinariatDarkBrand.background)
  })

  it('motyw ciemny ma ciemne tło i ciemne powierzchnie (q-dark)', () => {
    // Karty i szuflada dostają klasę `q-dark` z tłem `--q-dark`; jasna wartość
    // dawała jasne karty z białym tekstem (nieczytelne).
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }

    expect(luminance(ordinariatDarkBrand.background!)).toBeLessThan(0.05)
    expect(luminance(ordinariatDarkBrand.dark!)).toBeLessThan(0.05)
    expect(luminance(ordinariatDarkBrand.surface!)).toBeLessThan(0.05)
  })
})

describe('domyślne opcje wtyczek Quasara', () => {
  it('notify pokazuje komunikat na górze i po 4 s', () => {
    expect(ordinariatNotifyOptions?.position).toBe('top')
    expect(ordinariatNotifyOptions?.timeout).toBe(4000)
  })

  it('dialog układa przyciski w pionie na wąskim ekranie', () => {
    expect(ordinariatDialogOptions.stackButtons).toBe(true)
  })
})

describe('zmienne SASS Quasara', () => {
  const fromPackage = resolve(process.cwd(), 'src/quasar-variables.sass')
  const fromRoot = resolve(process.cwd(), 'packages/ui/src/quasar-variables.sass')
  const sass = readFileSync(existsSync(fromPackage) ? fromPackage : fromRoot, 'utf-8')

  it('ustawia promień zaokrągleń 12 px (AGENTS.md § 8.3)', () => {
    expect(sass).toMatch(/\$button-border-radius:\s*12px/)
    expect(sass).toMatch(/\$generic-border-radius:\s*12px/)
  })

  it('ustawia krój Poppins', () => {
    expect(sass).toMatch(/\$typography-font-family:.*Poppins/)
  })
})
