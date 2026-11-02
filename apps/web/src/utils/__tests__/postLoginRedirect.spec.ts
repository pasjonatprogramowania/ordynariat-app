import { describe, expect, it } from 'vitest'
import { ADMIN_PANEL_PATH, postLoginRedirect, shouldRedirectDemoAdminToPanel } from '../postLoginRedirect'

describe('postLoginRedirect', () => {
  it('konto admina trafia do panelu organizatora', () => {
    expect(postLoginRedirect('admin')).toEqual({ kind: 'admin', href: ADMIN_PANEL_PATH })
  })

  it('zwykły użytkownik zostaje w aplikacji pielgrzyma', () => {
    expect(postLoginRedirect('user')).toEqual({ kind: 'account' })
    expect(postLoginRedirect(undefined)).toEqual({ kind: 'account' })
  })

  it('demo@admin.pl w aplikacji pielgrzyma wraca do panelu, poza ekranem logowania', () => {
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'moje-konto')).toBe(true)
    expect(shouldRedirectDemoAdminToPanel(' Demo@Admin.PL ', 'plan')).toBe(true)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'logowanie')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@admin.pl', 'logowanie-kod')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel('demo@user.pl', 'moje-konto')).toBe(false)
    expect(shouldRedirectDemoAdminToPanel(undefined, 'moje-konto')).toBe(false)
  })
})
