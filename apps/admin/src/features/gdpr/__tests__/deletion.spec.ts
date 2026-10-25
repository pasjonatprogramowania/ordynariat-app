/**
 * Licznik wniosków o usunięcie (E3-14): 30 dni od daty wniosku,
 * poziomy ważności i czyszczenie HTML.
 */
import { describe, expect, it } from 'vitest'
import { daysLeft, requestSeverity, stripHtml } from '@/utils/gdpr'

const DAY_MS = 24 * 60 * 60 * 1000

describe('daysLeft (termin 30 dni)', () => {
  it('31 dni po wniosku daje -1 (po terminie)', () => {
    const requestedAt = new Date(Date.now() - 31 * DAY_MS).toISOString()
    expect(daysLeft(requestedAt)).toBe(-1)
  })

  it('wniosek sprzed chwili daje 30 dni', () => {
    expect(daysLeft(new Date().toISOString())).toBe(30)
  })

  it('zły format daty daje 0 (traktowany jak po terminie)', () => {
    expect(daysLeft('nie-data')).toBe(0)
  })
})

describe('requestSeverity (kolor wiersza)', () => {
  it('ujemne dni to błąd', () => {
    expect(requestSeverity(-1)).toBe('error')
  })

  it('10 lub mniej dni to ostrzeżenie', () => {
    expect(requestSeverity(10)).toBe('warning')
    expect(requestSeverity(0)).toBe('warning')
  })

  it('powyżej 10 dni jest ok', () => {
    expect(requestSeverity(11)).toBe('ok')
  })
})

describe('stripHtml (czysty tekst)', () => {
  it('usuwa znaczniki HTML', () => {
    expect(stripHtml('<p>Cześć <b>świecie</b></p>')).toBe('Cześć świecie')
  })

  it('zwykły tekst zostaje bez zmian', () => {
    expect(stripHtml('sama modlitwa')).toBe('sama modlitwa')
  })
})
