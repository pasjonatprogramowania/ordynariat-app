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
  it('zawiera 50 i 150 oraz jest posortowana rosnąco', () => {
    expect([...FONT_SCALES]).toContain(50)
    expect([...FONT_SCALES]).toContain(150)
    expect([...FONT_SCALES].sort((a, b) => a - b)).toEqual([...FONT_SCALES])
  })

  it('setFontScale(50) ustawia fontSize na 50%', () => {
    const ui = useUiStore()
    ui.setFontScale(50)
    expect(ui.fontScale).toBe(50)
    expect(document.documentElement.style.fontSize).toBe('50%')
  })

  it('setFontScale zapisuje preferencje w pamięci lokalnej urządzenia', () => {
    const ui = useUiStore()
    ui.setFontScale(130)
    const raw = localStorage.getItem('ordynariat:prefs')
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw ?? '{}')).toMatchObject({ fontScale: 130 })
  })

  it('applyTheme aktualizuje data-theme, więc tło wraca do jasnego', () => {
    const ui = useUiStore()
    ui.dark = false
    ui.applyTheme()
    expect(document.documentElement.dataset.theme).toBe('light')
    ui.dark = true
    ui.applyTheme()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})
