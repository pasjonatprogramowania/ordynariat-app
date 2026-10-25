/**
 * Testy progów ekranu statusu (E3-12) - czyste funkcje z `utils/status`.
 */
import { describe, expect, it } from 'vitest'
import { apiSeverity, backupSeverity, diskFreeSeverity } from '@/utils/status'

describe('diskFreeSeverity', () => {
  it('10% wolnego miejsca to ostrzeżenie', () => {
    expect(diskFreeSeverity(10)).toBe('warning')
  })

  it('30% wolnego miejsca to OK', () => {
    expect(diskFreeSeverity(30)).toBe('ok')
  })

  it('poniżej 5% to błąd', () => {
    expect(diskFreeSeverity(4)).toBe('error')
  })

  it('brak danych to błąd', () => {
    expect(diskFreeSeverity(null)).toBe('error')
  })
})

describe('backupSeverity', () => {
  it('brak backupu to błąd', () => {
    expect(backupSeverity(null)).toBe('error')
  })

  it('istniejący backup to OK', () => {
    expect(backupSeverity('2026-10-01T00:00:00Z')).toBe('ok')
  })
})

describe('apiSeverity', () => {
  it('zdrowe API to OK', () => {
    expect(apiSeverity(true)).toBe('ok')
  })

  it('niedostępne API to błąd', () => {
    expect(apiSeverity(false)).toBe('error')
  })
})
