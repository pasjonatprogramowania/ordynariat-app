/**
 * Eksport CSV (E3-13): separator `;`, BOM UTF-8, cytowanie pól specjalnych,
 * nagłówki z etykiet kolumn.
 */
import { describe, expect, it } from 'vitest'
import { toCsv } from '@/utils/csv'

const columns = [
  { key: 'firstName', label: 'Imię' },
  { key: 'notes', label: 'Notatka organizatora' },
] as const

describe('toCsv (E3-13)', () => {
  it('nagłówek używa etykiet kolumn', () => {
    const csv = toCsv([], [...columns])
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe('Imię;Notatka organizatora')
  })

  it('plik zaczyna się od BOM UTF-8', () => {
    expect(toCsv([], [...columns]).startsWith('\uFEFF')).toBe(true)
  })

  it('pole ze średnikiem i cudzysłowem jest cytowane', () => {
    const csv = toCsv([{ firstName: 'Jan', notes: 'a;b "cytat"' }], [...columns])
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[1]).toBe('Jan;"a;b ""cytat"""')
  })

  it('pole z nową linią jest cytowane', () => {
    const csv = toCsv([{ firstName: 'Jan', notes: 'linia1\nlinia2' }], [...columns])
    expect(csv).toContain('"linia1\nlinia2"')
  })

  it('puste wartości dają pustą komórkę', () => {
    const csv = toCsv([{ firstName: 'Jan', notes: null }], [...columns])
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')[1]).toBe('Jan;')
  })
})
