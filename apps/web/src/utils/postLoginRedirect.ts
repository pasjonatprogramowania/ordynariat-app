/**
 * Miejsce po zalogowaniu: konto z rolą `admin` przechodzi do panelu
 * organizatora, zwykły użytkownik zostaje w aplikacji pielgrzyma.
 */
export type PostLoginRedirect = { kind: 'admin'; href: string } | { kind: 'account' }

export const ADMIN_PANEL_PATH = '/admin/'
export const DEMO_ADMIN_EMAIL = 'demo@admin.pl'

/** Cordova pakuje panel jako plik /admin/index.html (hash router, ADR-0032). */
export const adminPanelHref = (): string => {
  const isCordova = typeof window !== 'undefined' && 'cordova' in window
  return isCordova ? '/admin/index.html' : ADMIN_PANEL_PATH
}

export const postLoginRedirect = (role: string | undefined): PostLoginRedirect =>
  role === 'admin' ? { kind: 'admin', href: adminPanelHref() } : { kind: 'account' }

/**
 * Konto demo organizatora nie może przeglądać aplikacji pielgrzyma - po
 * odtworzeniu sesji wracamy do panelu. Ekrany logowania są wyłączone, żeby
 * nie blokować ponownego logowania.
 */
export const shouldRedirectDemoAdminToPanel = (
  email: string | undefined,
  routeName: string | undefined,
): boolean => {
  if (email?.trim().toLowerCase() !== DEMO_ADMIN_EMAIL) return false
  return routeName !== 'logowanie' && routeName !== 'logowanie-kod'
}
