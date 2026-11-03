/** Wybór pielgrzymek docelowych (ADR-0028): deduplikacja i awaryjny kontekst. */
import { describe, expect, it } from 'vitest'
import { resolveTargets } from '../targets'

describe('resolveTargets', () => {
  it('zwraca wybrane identyfikatory bez duplikatów', () => {
    expect(resolveTargets(['a', 'b', 'a'], 'c')).toEqual(['a', 'b'])
  })

  it('pusta lista wraca do bieżącego kontekstu', () => {
    expect(resolveTargets([], 'c')).toEqual(['c'])
  })

  it('przycina spacje i ignoruje puste wpisy', () => {
    expect(resolveTargets(['  ', '', 'a ', ' a'], 'c')).toEqual(['a'])
  })

  it('pusty kontekst i pusta lista dają brak celów', () => {
    expect(resolveTargets([' ', ''], '  ')).toEqual([])
  })
})
