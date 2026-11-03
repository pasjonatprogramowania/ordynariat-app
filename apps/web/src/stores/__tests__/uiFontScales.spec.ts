/** Skale rozmiaru tekstu - dopuszczalne zmniejszanie poniżej 100%. */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('quasar', () => ({
  Dark: { set: vi.fn() },
  setCssVar: vi.fn(),
}))

import { FONT_SCALES, useUiStore } from '../ui'

beforeEach(() => {
  setActivePinia(createPinia())
  document.documentElement.style.fontSize = ''
})

describe('ui FONT_SCALES', () => {
  it('zawiera 80 i 90 oraz jest posortowana rosnąco', () => {
    expect([...FONT_SCALES]).toContain(80)
    expect([...FONT_SCALES]).toContain(90)
    expect([...FONT_SCALES].sort((a, b) => a - b)).toEqual([...FONT_SCALES])
  })

  it('setFontScale(80) ustawia fontSize na 80%', () => {
    const ui = useUiStore()
    ui.setFontScale(80)
    expect(ui.fontScale).toBe(80)
    expect(document.documentElement.style.fontSize).toBe('80%')
  })
})
