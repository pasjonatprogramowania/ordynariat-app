/**
 * Responsywny rozmiar strony tabeli: telefon 10, tablet 25, desktop 50.
 */
import { describe, expect, it } from 'vitest'
import { ROWS_PER_PAGE_OPTIONS, defaultRowsPerPage } from '../useResponsiveTable'

describe('defaultRowsPerPage', () => {
  it('telefon (< 600 px) pokazuje 10 wierszy', () => {
    expect(defaultRowsPerPage(360)).toBe(10)
    expect(defaultRowsPerPage(599)).toBe(10)
  })

  it('tablet (600-1279 px) pokazuje 25 wierszy', () => {
    expect(defaultRowsPerPage(600)).toBe(25)
    expect(defaultRowsPerPage(1024)).toBe(25)
    expect(defaultRowsPerPage(1279)).toBe(25)
  })

  it('desktop (>= 1280 px) pokazuje 50 wierszy', () => {
    expect(defaultRowsPerPage(1280)).toBe(50)
    expect(defaultRowsPerPage(1920)).toBe(50)
  })
})

describe('ROWS_PER_PAGE_OPTIONS', () => {
  it('zawiera wszystkie dozwolone rozmiary strony', () => {
    expect(ROWS_PER_PAGE_OPTIONS).toEqual([10, 25, 50, 100])
  })
})
