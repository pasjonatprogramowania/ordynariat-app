/**
 * Guard roli `admin` (E3-02): przekierowania, kompletność tabeli tras,
 * leniwe widoki i zakaz importów z `apps/web`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decideGuard } from '../guards'
import { routes } from '../routes'
import pl from '@/locales/pl.json'

const adminRoot = (): string => {
  const candidate = join(process.cwd(), 'apps', 'admin')
  return existsSync(join(candidate, 'src')) ? candidate : process.cwd()
}

describe('decideGuard - przekierowania', () => {
  it('brak sesji na trasie admina → /logowanie z redirect', () => {
    expect(
      decideGuard(
        {
          authenticated: false,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: false,
        },
        '/pielgrzymki',
      ),
    ).toEqual({ name: 'admin-login', redirect: '/pielgrzymki' })
  })

  it('sesja z rolą user → brak dostępu, bez żądania do kolekcji', () => {
    // Decyzja jest czysta - samo jej podjęcie nie dotyka sieci ani kolekcji.
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: true,
        },
        '/pielgrzymki/x/uczestnicy',
      ),
    ).toEqual({ name: 'admin-no-access' })
  })

  it('admin bez kontekstu na trasie kontekstowej → lista pielgrzymek', () => {
    expect(
      decideGuard(
        { authenticated: true, isAdmin: true, hasContext: false, requiresAdmin: true, requiresContext: true },
        '/pielgrzymki/x/uczestnicy',
      ),
    ).toEqual({ name: 'admin-pilgrimages' })
  })

  it('admin z kontekstem przechodzi bez przekierowania', () => {
    expect(
      decideGuard(
        { authenticated: true, isAdmin: true, hasContext: true, requiresAdmin: true, requiresContext: true },
        '/pielgrzymki/x/uczestnicy',
      ),
    ).toBeNull()
  })

  it('trasa publiczna nie wymaga sesji', () => {
    expect(
      decideGuard(
        {
          authenticated: false,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
        },
        '/logowanie',
      ),
    ).toBeNull()
  })

  it('zalogowany admin nie zostaje na ekranie logowania', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: true,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
          guestOnly: true,
        },
        '/logowanie',
      ),
    ).toEqual({ name: 'admin-pilgrimages' })
  })

  it('zalogowany użytkownik bez roli admin trafia na brak dostępu', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
          guestOnly: true,
        },
        '/logowanie',
      ),
    ).toEqual({ name: 'admin-no-access' })
  })

  it('ekran kodu bez oczekującego OTP wraca na logowanie z komunikatem', () => {
    expect(
      decideGuard(
        {
          authenticated: false,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
          guestOnly: true,
          requiresPendingOtp: true,
          hasPendingOtp: false,
        },
        '/logowanie/kod',
      ),
    ).toEqual({ name: 'admin-login', query: { expired: '1' } })
  })

  it('ekran kodu z oczekującym OTP przechodzi bez przekierowania', () => {
    expect(
      decideGuard(
        {
          authenticated: false,
          isAdmin: false,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
          guestOnly: true,
          requiresPendingOtp: true,
          hasPendingOtp: true,
        },
        '/logowanie/kod',
      ),
    ).toBeNull()
  })
})

describe('decideGuard - rola opiekuna (ADR-0042)', () => {
  it('opiekun przechodzi bramkę admina na liście pielgrzymek', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          isStaff: true,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: false,
        },
        '/pielgrzymki',
      ),
    ).toBeNull()
  })

  it('opiekun z kontekstem wchodzi na trasę kontekstową', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          isStaff: true,
          hasContext: true,
          requiresAdmin: true,
          requiresContext: true,
        },
        '/pielgrzymki/x/uczestnicy',
      ),
    ).toBeNull()
  })

  it('opiekun bez kontekstu na trasie kontekstowej → lista pielgrzymek', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          isStaff: true,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: true,
        },
        '/pielgrzymki/x/uczestnicy',
      ),
    ).toEqual({ name: 'admin-pilgrimages' })
  })

  it('opiekun na ekranie logowania nie zostaje (jak admin)', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          isStaff: true,
          hasContext: false,
          requiresAdmin: false,
          requiresContext: false,
          guestOnly: true,
        },
        '/logowanie',
      ),
    ).toEqual({ name: 'admin-pilgrimages' })
  })

  it('negatywny: gość bez sesji dalej na logowanie z redirect', () => {
    expect(
      decideGuard(
        {
          authenticated: false,
          isAdmin: false,
          isStaff: false,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: false,
        },
        '/pielgrzymki',
      ),
    ).toEqual({ name: 'admin-login', redirect: '/pielgrzymki' })
  })

  it('negatywny: zalogowany bez roli personelu dalej na brak dostępu', () => {
    expect(
      decideGuard(
        {
          authenticated: true,
          isAdmin: false,
          isStaff: false,
          hasContext: false,
          requiresAdmin: true,
          requiresContext: false,
        },
        '/pielgrzymki',
      ),
    ).toEqual({ name: 'admin-no-access' })
  })
})

describe('decideGuard - trasy tylko dla administratora (ADR-0072)', () => {
  const opiekun = {
    authenticated: true,
    isAdmin: false,
    isStaff: true,
    hasContext: false,
    requiresAdmin: true,
    requiresContext: false,
    requiresFullAdmin: true,
  }

  it('opiekun nie wchodzi na trasę tylko dla administratora → lista pielgrzymek', () => {
    expect(decideGuard(opiekun, '/opinie')).toEqual({ name: 'admin-pilgrimages' })
  })

  it('administrator wchodzi na trasę tylko dla administratora', () => {
    expect(decideGuard({ ...opiekun, isAdmin: true }, '/opinie')).toBeNull()
  })

  it('trasa opinii anonimowych ma flagę administratora', () => {
    const feedback = routes.find((route) => route.name === 'admin-feedback')
    expect(feedback?.meta?.requiresFullAdmin).toBe(true)
  })
})

describe('tabela tras - kompletność', () => {
  const titleOf = (key: string): unknown =>
    key.split('.').reduce<unknown>((acc, part) => {
      if (typeof acc === 'object' && acc !== null && part in acc) {
        return (acc as Record<string, unknown>)[part]
      }
      return undefined
    }, pl)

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

  it('nieznana trasa ma własny widok, nie redirect na /', () => {
    const fallback = routes.find((r) => r.path === '/:pathMatch(.*)*')
    expect(fallback?.name).toBe('admin-not-found')
    expect(fallback?.redirect).toBeUndefined()
  })
})

describe('izolacja od apps/web', () => {
  const sources = (dir: string): string[] => {
    const out: string[] = []
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) out.push(...sources(full))
      else if (/\.(ts|vue)$/.test(entry)) out.push(full)
    }
    return out
  }

  it('żaden plik nie importuje z apps/web', () => {
    const dir = resolve(adminRoot(), 'src')
    const offenders = sources(dir).filter((file) =>
      /from\s+['"]@?apps\/web\//.test(readFileSync(file, 'utf-8')),
    )
    expect(offenders).toEqual([])
  })

  it('komponenty OTP istnieją wyłącznie w packages/ui', () => {
    const directories = [resolve(adminRoot(), 'src'), resolve(adminRoot(), '..', 'web', 'src')]
    const offenders = directories
      .flatMap((dir) => sources(dir))
      .filter((file) => /[\\/](OtpCodeInput|ResendCooldown)\.vue$/.test(file))

    expect(offenders).toEqual([])
  })
})
