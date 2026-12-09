/**
 * Decyzja guarda - czysta funkcja, testowana bez routera i bez sieci.
 *
 * Kolejność: brak sesji → logowanie; sesja bez roli `admin` → brak dostępu;
 * opiekun na trasie tylko dla administratora (ADR-0072) → lista pielgrzymek;
 * brak kontekstu na trasie kontekstowej → lista pielgrzymek.
 */
export interface GuardState {
  authenticated: boolean
  isAdmin: boolean
  /** Personel panelu (admin lub opiekun, ADR-0042). Brak = fallback do `isAdmin`. */
  isStaff?: boolean
  hasContext: boolean
  requiresAdmin: boolean
  requiresContext: boolean
  /** Trasa tylko dla roli `admin`; opiekun (personel bez `admin`) trafia na listę pielgrzymek (ADR-0072). */
  requiresFullAdmin?: boolean
  /** Trasa tylko dla gości (logowanie) - zalogowany nie ma tu czego szukać. */
  guestOnly?: boolean
  /** Trasa weryfikacji kodu wymaga zapisanego (i niewygasłego) oczekującego OTP. */
  requiresPendingOtp?: boolean
  hasPendingOtp?: boolean
}

export interface GuardRedirect {
  /** Nazwa trasy docelowej. */
  name: string
  /** Oryginalna ścieżka - po zalogowaniu wracamy, skąd przyszedł organizator. */
  redirect?: string
  /** Komunikat na ekranie docelowym (np. wygasły kod). */
  query?: Record<string, string>
}

export const decideGuard = (state: GuardState, fullPath: string): GuardRedirect | null => {
  /** Opiekun przechodzi bramkę admina (read-only w UI), gość bez sesji dalej na logowanie. */
  const staff = state.isStaff ?? state.isAdmin
  if (state.guestOnly && state.authenticated) {
    return { name: staff ? 'admin-pilgrimages' : 'admin-no-access' }
  }
  if (state.requiresPendingOtp && !state.hasPendingOtp) {
    return { name: 'admin-login', query: { expired: '1' } }
  }
  if (!state.requiresAdmin) return null
  if (!state.authenticated) return { name: 'admin-login', redirect: fullPath }
  if (!staff) return { name: 'admin-no-access' }
  if (state.requiresFullAdmin && !state.isAdmin) return { name: 'admin-pilgrimages' }
  if (state.requiresContext && !state.hasContext) return { name: 'admin-pilgrimages' }
  return null
}
