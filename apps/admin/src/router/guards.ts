/**
 * Decyzja guarda - czysta funkcja, testowana bez routera i bez sieci.
 *
 * Kolejność: brak sesji → logowanie; sesja bez roli `admin` → brak dostępu;
 * brak kontekstu na trasie kontekstowej → lista pielgrzymek.
 */
export interface GuardState {
  authenticated: boolean
  isAdmin: boolean
  hasContext: boolean
  requiresAdmin: boolean
  requiresContext: boolean
  /** Trasa tylko dla gości (logowanie) - zalogowany nie ma tu czego szukać. */
  guestOnly?: boolean
}

export interface GuardRedirect {
  /** Nazwa trasy docelowej. */
  name: string
  /** Oryginalna ścieżka - po zalogowaniu wracamy, skąd przyszedł organizator. */
  redirect?: string
}

export const decideGuard = (state: GuardState, fullPath: string): GuardRedirect | null => {
  if (state.guestOnly && state.authenticated) {
    return { name: state.isAdmin ? 'admin-pilgrimages' : 'admin-no-access' }
  }
  if (!state.requiresAdmin) return null
  if (!state.authenticated) return { name: 'admin-login', redirect: fullPath }
  if (!state.isAdmin) return { name: 'admin-no-access' }
  if (state.requiresContext && !state.hasContext) return { name: 'admin-pilgrimages' }
  return null
}
