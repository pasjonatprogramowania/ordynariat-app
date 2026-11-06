import { describe, expect, it } from 'vitest'
import { decideAuthGuard, safeRedirectPath } from '../guards'

describe('safeRedirectPath', () => {
  it('zachowuje lokalną ścieżkę z zapytaniem i fragmentem', () => {
    expect(safeRedirectPath('/mapa?punkt=1#start')).toBe('/mapa?punkt=1#start')
  })

  it('odrzuca adresy poza aplikacją', () => {
    expect(safeRedirectPath('https://evil.example')).toBeNull()
    expect(safeRedirectPath('//evil.example')).toBeNull()
    expect(safeRedirectPath('/\\evil.example')).toBeNull()
    expect(safeRedirectPath('javascript:alert(1)')).toBeNull()
    expect(safeRedirectPath(null)).toBeNull()
  })
})

describe('decideAuthGuard', () => {
  it('gość na chronionej trasie trafia na logowanie z celem', () => {
    expect(
      decideAuthGuard({ authenticated: false, requiresAuth: true, guestOnly: false }, '/mapa/punkty?tab=1'),
    ).toEqual({ name: 'logowanie', query: { redirect: '/mapa/punkty?tab=1' } })
  })

  it('gość na publicznej trasie przechodzi bez przekierowania', () => {
    expect(
      decideAuthGuard({ authenticated: false, requiresAuth: false, guestOnly: false }, '/spiewnik'),
    ).toBeNull()
  })

  it('zalogowany wraca na zapisany cel zamiast na konto', () => {
    expect(
      decideAuthGuard(
        { authenticated: true, requiresAuth: false, guestOnly: true, redirect: '/aktualnosci' },
        '/logowanie?redirect=/aktualnosci',
      ),
    ).toEqual('/aktualnosci')
  })

  it('zalogowany nie zostaje na logowaniu bez celu', () => {
    expect(
      decideAuthGuard({ authenticated: true, requiresAuth: false, guestOnly: true }, '/logowanie'),
    ).toEqual({ name: 'moje-konto' })
  })

  it('odrzuca cel logowania, żeby nie zapętlić przekierowania', () => {
    expect(
      decideAuthGuard(
        {
          authenticated: true,
          requiresAuth: false,
          guestOnly: true,
          redirect: '/logowanie/kod',
        },
        '/logowanie?redirect=/logowanie/kod',
      ),
    ).toEqual({ name: 'moje-konto' })
  })

  it('zalogowany na chronionej trasie przechodzi', () => {
    expect(decideAuthGuard({ authenticated: true, requiresAuth: true, guestOnly: false }, '/plan')).toBeNull()
  })
})
