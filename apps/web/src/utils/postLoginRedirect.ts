/**
 * Miejsce po zalogowaniu: konto z rolą `admin` przechodzi do panelu
 * organizatora, zwykły użytkownik zostaje w aplikacji pielgrzyma.
 */
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export type PostLoginRedirect = { kind: 'admin'; href: string } | { kind: 'account' }

export const ADMIN_PANEL_PATH = '/admin/'
export const DEMO_ADMIN_EMAIL = 'demo@admin.pl'
export const DEMO_ADMIN_ALLOWED_FEATURE_PATHS = ['/msza', '/tlumacz', '/asystent'] as const

const DEMO_ADMIN_ALLOWED_ROUTES = new Set(['logowanie', 'logowanie-kod', 'msza', 'tlumacz', 'asystent'])

const normalizedRoutePath = (pathname: string, hash = ''): string => {
  const raw = hash.startsWith('#/') ? hash.slice(1) : pathname
  const path = raw.split(/[?#]/)[0] || '/'
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

/** Sprawdza adres przeglądarki (także hash w Cordovie): funkcje aplikacji nie cofają demo-admina do panelu (ADR-0090). */
export const isDemoAdminAllowedLocation = (pathname: string, hash = ''): boolean => {
  const path = normalizedRoutePath(pathname, hash)
  return ['/logowanie', '/logowanie-kod', ...DEMO_ADMIN_ALLOWED_FEATURE_PATHS].some(
    (allowed) => path === allowed || path.startsWith(`${allowed}/`),
  )
}

/** Cordova pakuje panel jako plik /admin/index.html (hash router, ADR-0032). */
export const adminPanelHref = (): string => {
  return isCordovaApp() ? '/admin/index.html' : ADMIN_PANEL_PATH
}

export const postLoginRedirect = (role: string | undefined): PostLoginRedirect =>
  role === 'admin' ? { kind: 'admin', href: adminPanelHref() } : { kind: 'account' }

/**
 * Konto demo organizatora wraca do panelu, chyba że jest na logowaniu
 * lub w jednej z funkcji aplikacji udostępnionych personelowi (ADR-0090).
 */
export const shouldRedirectDemoAdminToPanel = (
  email: string | undefined,
  routeName: string | undefined,
): boolean => {
  if (email?.trim().toLowerCase() !== DEMO_ADMIN_EMAIL) return false
  return !routeName || !DEMO_ADMIN_ALLOWED_ROUTES.has(routeName)
}
