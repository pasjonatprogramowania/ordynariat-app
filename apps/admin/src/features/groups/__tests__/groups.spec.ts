/**
 * Grupy (E3-07): partie zapisu i walidacja koloru z palety.
 */
import { describe, expect, it } from 'vitest'
import { GROUP_COLORS } from '@ordynariat/shared'
import { batchIds, isValidGroupColor } from '@/utils/groups'

describe('batchIds (partie chronią SQLite przed długim zapisem)', () => {
  it('120 identyfikatorów dzieli na 50/50/20', () => {
    const ids = Array.from({ length: 120 }, (_, i) => `p${i}`)
    const batches = batchIds(ids)
    expect(batches).toHaveLength(3)
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20])
  })

  it('pusta lista to brak partii', () => {
    expect(batchIds([])).toEqual([])
  })

  it('niestandardowy rozmiar partii', () => {
    expect(batchIds([1, 2, 3, 4, 5], 2).map((b) => b.length)).toEqual([2, 2, 1])
  })
})

describe('isValidGroupColor (tylko kolory z palety)', () => {
  it('akceptuje każdy kolor z GROUP_COLORS', () => {
    for (const color of GROUP_COLORS) {
      expect(isValidGroupColor(color)).toBe(true)
    }
  })

  it('odrzuca kolor spoza palety', () => {
    expect(isValidGroupColor('#FF0000')).toBe(false)
  })

  it('odrzuca pustą wartość i null', () => {
    expect(isValidGroupColor(undefined)).toBe(false)
    expect(isValidGroupColor(null)).toBe(false)
    expect(isValidGroupColor('')).toBe(false)
  })
})
