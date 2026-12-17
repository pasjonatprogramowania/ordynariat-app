// G1 (#582): kolor grupy nadaje aplikacja - kolejny wolny z palety.
import { describe, expect, it } from 'vitest'
import { GROUP_COLORS } from '@ordynariat/shared'
import { isValidGroupColor, nextGroupColor } from '../groups'

describe('nextGroupColor', () => {
  it('brak grup → pierwszy kolor palety', () => {
    expect(nextGroupColor([])).toBe(GROUP_COLORS[0])
  })

  it('pomija zajęte kolory (wielkość liter bez znaczenia)', () => {
    const used = [GROUP_COLORS[0].toLowerCase(), GROUP_COLORS[2]]
    expect(nextGroupColor(used)).toBe(GROUP_COLORS[1])
  })

  it('pełna paleta → rotacja, zawsze poprawny kolor', () => {
    const color = nextGroupColor([...GROUP_COLORS])
    expect(isValidGroupColor(color)).toBe(true)
  })
})
