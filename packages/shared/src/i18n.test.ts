import { describe, expect, it } from 'vitest'
import { polishDateTimeFormats, polishNumberFormats, polishPluralRule } from './i18n.js'

describe('polishPluralRule', () => {
  it.each([
    [1, 0],
    [2, 1],
    [4, 1],
    [5, 2],
    [12, 2],
    [22, 1],
    [25, 2],
    [0, 2],
  ])('liczba %i wybiera formę %i', (count, form) => {
    expect(polishPluralRule(count, 4)).toBe(form)
  })

  it('dla trzech form zwraca trzecią zamiast fourth', () => {
    expect(polishPluralRule(5, 3)).toBe(2)
  })

  it('liczba niecałkowita używa formy other', () => {
    expect(polishPluralRule(1.5, 4)).toBe(3)
  })

  it('eksportuje polskie formaty daty i liczby', () => {
    expect(polishDateTimeFormats.short.dateStyle).toBe('medium')
    expect(polishNumberFormats.decimal.minimumFractionDigits).toBe(1)
  })
})
