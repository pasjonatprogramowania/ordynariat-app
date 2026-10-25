/** Progi ekranu statusu (E3-12). */
export type StatusSeverity = 'ok' | 'warning' | 'error'

/** Wolne miejsce: < 15% = warning, < 5% = error, brak danych = error z instrukcją. */
export const diskFreeSeverity = (percent: number | null): StatusSeverity => {
  if (percent === null) return 'error'
  if (percent < 5) return 'error'
  if (percent < 15) return 'warning'
  return 'ok'
}

/** Brak informacji o backupie jest błędem - organizator nie wie, czy dane są bezpieczne. */
export const backupSeverity = (lastBackupAt: string | null): StatusSeverity => (lastBackupAt ? 'ok' : 'error')

export const apiSeverity = (healthy: boolean): StatusSeverity => (healthy ? 'ok' : 'error')
