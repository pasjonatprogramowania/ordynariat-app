import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import router from '../index'
import { installAuthGuard } from '../guards'

const sessionState = { isAuthenticated: false }

installAuthGuard(router, () => sessionState)

// Leniwe widoki tras kompilują się przy pierwszym wejściu na trasę. Na zimnym cache
// (Windows, równoległe testy) pierwsze wejście na `/aktualnosci` przekracza domyślny
// limit 5 s. Limit dotyczy tylko tego zestawu; warm run trwa ~2 ms.
describe('router - bramki sesji', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    sessionState.isAuthenticated = false
    setActivePinia(createPinia())
    await router.push('/plan')
  }, 30_000)

  it('domyślnie daje zwykłe adresy bez #', () => {
    expect(router.resolve('/plan').href).toBe('/plan')
  })

  it('gość na chronionej trasie trafia na logowanie z celem', async () => {
    await router.push('/mapa/punkty')

    expect(router.currentRoute.value.name).toBe('logowanie')
    expect(router.currentRoute.value.query.redirect).toBe('/mapa/punkty')
  })

  it('zalogowany wchodzi na chronioną trasę bez przekierowania', async () => {
    sessionState.isAuthenticated = true

    await router.push('/aktualnosci')

    expect(router.currentRoute.value.name).toBe('aktualnosci')
  })

  it('zalogowany nie widzi ekranu logowania', async () => {
    sessionState.isAuthenticated = true

    await router.push('/logowanie')

    expect(router.currentRoute.value.name).toBe('plan')
  })
})

describe('router - jawne przełączenie konta (?switch=1)', () => {
  const makeSwitchRouter = (session: { isAuthenticated: boolean; logout: () => void }) => {
    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/logowanie',
          name: 'logowanie',
          component: { template: '<div />' },
          meta: { guestOnly: true },
        },
        {
          path: '/plan',
          name: 'plan',
          component: { template: '<div />' },
          meta: { requiresAuth: true },
        },
      ],
    })
    installAuthGuard(testRouter, () => session)
    return testRouter
  }

  it('?switch=1 + zalogowany wylogowuje raz i ląduje na logowaniu', async () => {
    const session = {
      isAuthenticated: true,
      logout: vi.fn(() => {
        session.isAuthenticated = false
      }),
    }
    const testRouter = makeSwitchRouter(session)

    await testRouter.push('/logowanie?switch=1')

    expect(session.logout).toHaveBeenCalledTimes(1)
    expect(testRouter.currentRoute.value.name).toBe('logowanie')
  })

  it('?switch=1 + niezalogowany nie woła logout', async () => {
    const session = { isAuthenticated: false, logout: vi.fn() }
    const testRouter = makeSwitchRouter(session)

    await testRouter.push('/logowanie?switch=1')

    expect(session.logout).not.toHaveBeenCalled()
    expect(testRouter.currentRoute.value.name).toBe('logowanie')
  })

  it('brak ?switch + zalogowany gość odbija się na plan', async () => {
    const session = { isAuthenticated: true, logout: vi.fn() }
    const testRouter = makeSwitchRouter(session)

    await testRouter.push('/logowanie')

    expect(session.logout).not.toHaveBeenCalled()
    expect(testRouter.currentRoute.value.name).toBe('plan')
  })
})

// #583: tłumacz dokumentów i asystent AI usunięte (ADR-0105) — stare adresy kończą na „nie znaleziono”.
describe('router - usunięte funkcje (ADR-0105)', () => {
  it.each(['/tlumacz', '/asystent'])('%s nie jest już trasą aplikacji', (path) => {
    expect(router.hasRoute('tlumacz')).toBe(false)
    expect(router.hasRoute('asystent')).toBe(false)
    expect(router.resolve(path).name).toBe('nie-znaleziono')
  })
})
