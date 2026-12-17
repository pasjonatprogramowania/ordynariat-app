import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { decideAuthGuard, decideFeatureGuard, installFeatureGuard, safeRedirectPath } from '../guards'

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

describe('decideFeatureGuard (ADR-0093)', () => {
  it('wyłączona funkcja grupy przekierowuje na plan; trasa podrzędna też', () => {
    expect(decideFeatureGuard('nagrania', ['nagrania'])).toEqual({ name: 'plan' })
    expect(decideFeatureGuard('chat-room', ['chat'])).toEqual({ name: 'plan' })
  })

  it('włączona funkcja, inna grupa (pusta lista) i trasa spoza rejestru przechodzą', () => {
    expect(decideFeatureGuard('nagrania', ['msza'])).toBeNull()
    expect(decideFeatureGuard('nagrania', [])).toBeNull()
    expect(decideFeatureGuard('ustawienia', ['nagrania'])).toBeNull()
    expect(decideFeatureGuard(undefined, ['nagrania'])).toBeNull()
  })
})

describe('installFeatureGuard (ADR-0093)', () => {
  const makeRouter = () =>
    createRouter({
      history: createMemoryHistory(),
      routes: ['plan', 'nagrania', 'msza'].map((name) => ({
        path: `/${name}`,
        name,
        component: { render: () => null },
      })),
    })

  it('deep link do wyłączonej zakładki kończy się na planie z komunikatem', async () => {
    const router = makeRouter()
    const onBlocked = vi.fn()
    installFeatureGuard(router, () => ['nagrania'], onBlocked)
    await router.push('/nagrania')
    expect(router.currentRoute.value.name).toBe('plan')
    expect(onBlocked).toHaveBeenCalledTimes(1)
    await router.push('/msza')
    expect(router.currentRoute.value.name).toBe('msza')
  })

  it('recheck po odświeżeniu listy opuszcza zakładkę wyłączoną w międzyczasie', async () => {
    const router = makeRouter()
    let disabled: string[] = []
    const onBlocked = vi.fn()
    const recheck = installFeatureGuard(router, () => disabled, onBlocked)
    await router.push('/msza')
    disabled = ['msza']
    recheck()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('plan')
    expect(onBlocked).toHaveBeenCalledTimes(1)
  })
})
