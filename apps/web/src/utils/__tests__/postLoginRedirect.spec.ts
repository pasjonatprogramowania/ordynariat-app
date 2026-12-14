import { afterEach, describe, expect, it } from 'vitest'
import {
  ADMIN_PANEL_PATH,
  adminPanelHref,
  isDemoAdminAllowedLocation,
  postLoginRedirect,
  shouldRedirectDemoAdminToPanel,
} from '../postLoginRedirect'

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).cordova
})

describe('postLoginRedirect', () => {
  it('konto admina trafia do panelu organizatora', () => {
    expect(postLoginRedirect('admin')).toEqual({ kind: 'admin', href: ADMIN_PANEL_PATH })
  })

  it('w Cordovie panel jest plikiem /admin/index.html (hash router)', () => {
    ;(window as unknown as Record<string, unknown>).cordova = {}
    expect(adminPanelHref()).toBe('/admin/index.html')
    expect(postLoginRedirect('admin')).toEqual({ kind: 'admin', href: '/admin/index.html' })
  })

  it('zwykły użytkownik zostaje w aplikacji pielgrzyma', () => {
    expect(postLoginRedirect('user')).toEqual({ kind: 'account' })
    expect(postLoginRedirect(undefined)).toEqual({ kind: 'account' })
  })

  it('demo@admin.pl w aplikacji pielgrzyma wraca do panelu, poza logowaniem i funkcjami aplikacji (ADR-0090)', () => {
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'moje-konto')).toBe(true)
    expect(shouldRedirectDemoAdminToPanel(' Demo@Admin.PL ', 'plan')).toBe(true)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'logowanie')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'logowanie-kod')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'msza')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'tlumacz')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'asystent')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@user.pl', 'moje-konto')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel(undefined, 'moje-konto')).toBe(false)
  })

  it('isDemoAdminAllowedLocation rozpoznaje funkcje aplikacji na webie i w hash-routerze Cordovy', () => {
    expect(isDemoAdminAllowedLocation('/msza')).toBe(true)
    expect(isDemoAdminAllowedLocation('/tlumacz/')).toBe(true)
    expect(isDemoAdminAllowedLocation('/asystent')).toBe(true)
    expect(isDemoAdminAllowedLocation('/plan')).toBe(false)
    expect(isDemoAdminAllowedLocation('/index.html', '#/msza')).toBe(true)
    expect(isDemoAdminAllowedLocation('/index.html', '#/plan')).toBe(false)
  })
})
