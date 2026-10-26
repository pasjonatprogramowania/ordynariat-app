import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ordinariatBrand,
  ordinariatDarkBrand,
  ordinariatDialogOptions,
  ordinariatNotifyOptions,
} from './quasar-brand.js'

describe('paleta marki', () => {
  it('używa kolorów z niezmienników designu (AGENTS.md § 8.3)', () => {
    expect(ordinariatBrand?.primary).toBe('#35444C')
    expect(ordinariatBrand?.secondary).toBe('#1A1A00')
    expect(ordinariatBrand?.background).toBe('#E6E6E6')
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

  it('zeruje promień zaokrągleń', () => {
    expect(sass).toMatch(/\$button-border-radius:\s*0px/)
    expect(sass).toMatch(/\$generic-border-radius:\s*0px/)
  })

  it('ustawia krój Poppins', () => {
    expect(sass).toMatch(/\$typography-font-family:.*Poppins/)
  })
})
