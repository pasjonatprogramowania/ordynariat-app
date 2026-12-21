/**
 * Testy szkieletu E3-01: base `/admin/`, pełna tabela tras, leniwe widoki
 * i brak odwołań do `/assets/` bez prefiksu w zbudowanym index.html.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const adminRoot = (): string => {
  const candidate = join(process.cwd(), 'apps', 'admin')
  return existsSync(join(candidate, 'vite.config.ts')) ? candidate : process.cwd()
}
import { routes } from '../routes'
import pl from '@/locales/pl.json'

const REQUIRED_ROUTES = [
  'admin-login',
  'admin-otp',
  'admin-no-access',
  'admin-pilgrimages',
  'admin-pilgrimage',
  'admin-participants',
  'admin-participant',
  'admin-groups',
  'admin-songs',
  'admin-prayers',
  'admin-plan',
  'admin-map-points',
  'admin-users',
  'admin-access-log',
  'admin-not-found',
  // Parytet z zakładkami pielgrzyma: dane w edycji, funkcje urządzenia w podglądzie.
  'admin-contacts',
  'admin-feedback',
  'admin-account',
  'admin-feature-msza',
]

const titleOf = (key: string): unknown =>
  key.split('.').reduce<unknown>((acc, part) => {
    if (typeof acc === 'object' && acc !== null && part in acc) {
      return (acc as Record<string, unknown>)[part]
    }
    return undefined
  }, pl)

describe('base aplikacji', () => {
  it('base pochodzi z env, domyślnie /admin/ - nie jest wpisany na sztywno', () => {
    const config = readFileSync(resolve(adminRoot(), 'vite.config.ts'), 'utf-8')
    expect(config).toContain("base: process.env.VITE_BASE_PATH ?? '/admin/'")
  })

  it('zbudowany index.html odwołuje się wyłącznie do /admin/assets/', () => {
    const file = resolve(adminRoot(), 'dist/index.html')
    if (!existsSync(file)) return

    const html = readFileSync(file, 'utf-8')
    const assetUrls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1] ?? '')
      .filter((url) => url.startsWith('/') && !url.startsWith('//'))

    expect(assetUrls.length).toBeGreaterThan(0)
    for (const url of assetUrls) expect(url.startsWith('/admin/')).toBe(true)
  })
})

describe('tabela tras panelu', () => {
  it('zawiera wszystkie trasy z kontraktu E3-01', () => {
    const names = routes.map((route) => route.name).filter(Boolean)
    expect(names).toEqual(expect.arrayContaining(REQUIRED_ROUTES))
  })

  it('każda trasa z widokiem ma titleKey obecny w pl.json', () => {
    for (const route of routes) {
      if (typeof route.component !== 'function') continue
      const key = (route.meta?.titleKey as string | undefined) ?? ''
      expect(key.length, `trasa ${String(route.name)}`).toBeGreaterThan(0)
      expect(titleOf(key), `klucz ${key}`).toBeTypeOf('string')
    }
  })

  it('wszystkie widoki są leniwe (funkcje, nie obiekty)', () => {
    for (const route of routes) {
      if (route.redirect) continue
      expect(typeof route.component, `trasa ${String(route.name)}`).toBe('function')
    }
  })

  it('trasy kontekstowe wymagają roli admin i kontekstu pielgrzymki', () => {
    const contextRoutes = routes.filter((route) => route.meta?.requiresAdminContext === true)
    expect(contextRoutes.map((route) => route.name)).toEqual(
      expect.arrayContaining([
        'admin-participants',
        'admin-participant',
        'admin-groups',
        'admin-songs',
        'admin-prayers',
        'admin-plan',
        'admin-map-points',
      ]),
    )
    for (const route of contextRoutes) expect(route.meta?.requiresAdmin).toBe(true)
  })

  it('moduły administracyjne z menu mają guard roli admin', () => {
    for (const name of ['admin-pilgrimages', 'admin-users', 'admin-access-log']) {
      const route = routes.find((item) => item.name === name)
      expect(route, `trasa ${name}`).toBeDefined()
      expect(route?.meta?.requiresAdmin, `guard trasy ${name}`).toBe(true)
    }
  })

  it('zakładka Wniosków RODO usunięta z panelu (decyzja właściciela)', () => {
    expect(routes.find((route) => route.name === 'admin-gdpr')).toBeUndefined()
    expect(routes.find((route) => route.path === '/wnioski-rodo')).toBeUndefined()
  })

  it('zakładka Osób usunięta z panelu (decyzja właściciela)', () => {
    expect(routes.find((route) => route.name === 'admin-people')).toBeUndefined()
    expect(routes.find((route) => route.path === '/osoby')).toBeUndefined()
  })

  it('zakładka Zapisane offline usunięta z panelu (ADR-0090)', () => {
    expect(routes.find((route) => route.name === 'admin-feature-zapisane-offline')).toBeUndefined()
    expect(routes.find((route) => route.path === '/funkcje/zapisane-offline')).toBeUndefined()
  })

  it('zakładki Zapisy i Status usunięte z panelu (#650)', () => {
    expect(routes.find((route) => route.name === 'admin-signup')).toBeUndefined()
    expect(routes.find((route) => route.path === '/zapis')).toBeUndefined()
    expect(routes.find((route) => route.name === 'admin-statistics')).toBeUndefined()
    expect(routes.find((route) => route.path === '/statystyki')).toBeUndefined()
  })

  it('zakładka Rejestr zgód usunięta z panelu (ADR-0101)', () => {
    expect(routes.find((route) => route.name === 'admin-consents')).toBeUndefined()
    expect(routes.find((route) => route.path === '/zgody')).toBeUndefined()
  })

  it('msza na żywo renderuje wbudowany widok AdminLiveMassView; tłumacz i asystent usunięte (#650, ADR-0105)', () => {
    expect(routes.find((item) => item.name === 'admin-feature-tlumacz')).toBeUndefined()
    expect(routes.find((item) => item.name === 'admin-feature-asystent')).toBeUndefined()
    const route = routes.find((item) => item.name === 'admin-feature-msza')
    expect(route).toBeDefined()
    expect(route?.path).toBe('/funkcje/msza')
    expect(route?.meta?.titleKey).toBe('liveMass.title')
    expect(typeof route?.component).toBe('function')
  })

  it('nieznana trasa ma własny widok, nie redirect na /', () => {
    const fallback = routes.find((route) => route.path === '/:pathMatch(.*)*')
    expect(fallback?.name).toBe('admin-not-found')
    expect(fallback?.redirect).toBeUndefined()
  })
})
