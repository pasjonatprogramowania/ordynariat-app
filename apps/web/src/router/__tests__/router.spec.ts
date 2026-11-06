import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import router from '../index'
import { installAuthGuard } from '../guards'

const sessionState = { isAuthenticated: false }

installAuthGuard(router, () => sessionState)

describe('router - bramki sesji', () => {
  beforeEach(async () => {
    sessionState.isAuthenticated = false
    setActivePinia(createPinia())
    await router.push('/plan')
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

    expect(router.currentRoute.value.name).toBe('moje-konto')
  })
})
