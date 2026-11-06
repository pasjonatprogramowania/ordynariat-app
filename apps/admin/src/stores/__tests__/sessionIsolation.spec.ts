/**
 * A-05: panel organizatora nie może wylogować pielgrzyma ani skasować jego cache.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAdminSessionStore } from '../adminSession'

const WEB_TOKEN = 'ordynariat:web:token'
const WEB_CACHE = 'ordynariat:web:cache:v2:plan_days:p1'
const ADMIN_TOKEN = 'ordynariat:admin:token'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('sesja panelu vs pielgrzym', () => {
  it('wylogowanie panelu nie usuwa sesji ani cache pielgrzyma', () => {
    localStorage.setItem(WEB_TOKEN, 'token-pielgrzyma')
    localStorage.setItem(WEB_CACHE, '{"data":[],"updatedAt":1}')
    localStorage.setItem(ADMIN_TOKEN, 'token-organizatora')
    const session = useAdminSessionStore()
    session.restore()

    session.logout()

    expect(localStorage.getItem(WEB_TOKEN)).toBe('token-pielgrzyma')
    expect(localStorage.getItem(WEB_CACHE)).not.toBeNull()
    expect(localStorage.getItem(ADMIN_TOKEN)).toBeNull()
  })
})
