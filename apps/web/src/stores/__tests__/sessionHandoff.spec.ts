/**
 * A-05: sesja pielgrzyma i panelu organizatora mają osobne klucze w localStorage.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSessionStore } from '../session'

const storedUser = {
  id: 'usr1',
  email: 'jan@example.com',
  role: 'admin',
  consentMarketing: false,
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('sesja web vs panel', () => {
  it('po restarcie store widzi token przed restore (bramki tras)', () => {
    localStorage.setItem('ordynariat:web:token', 'token-testowy')
    const session = useSessionStore()

    expect(session.isAuthenticated).toBe(true)
  })

  it('przekazuje sesję do panelu i nie traci jej przy wylogowaniu pielgrzyma', () => {
    localStorage.setItem('ordynariat:web:token', 'token-admina')
    localStorage.setItem('ordynariat:web:user', JSON.stringify(storedUser))
    const session = useSessionStore()
    session.restore()

    session.handoffToAdmin()

    expect(localStorage.getItem('ordynariat:admin:token')).toBe('token-admina')
    session.logout()
    expect(localStorage.getItem('ordynariat:web:token')).toBeNull()
    expect(localStorage.getItem('ordynariat:admin:token')).toBe('token-admina')
  })
})
