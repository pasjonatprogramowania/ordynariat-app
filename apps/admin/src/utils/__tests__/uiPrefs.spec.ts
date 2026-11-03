import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('quasar', () => ({
  Dark: { set: vi.fn() },
  setCssVar: vi.fn(),
}))

import {
  ADMIN_PREFS_KEY,
  FONT_SCALES,
  applyAdminTextScale,
  applyAdminTheme,
  normalizeFontScale,
  readAdminPrefs,
} from '../uiPrefs'

describe('admin uiPrefs', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.style.fontSize = ''
    document.documentElement.style.backgroundColor = ''
    delete document.documentElement.dataset.theme
  })

  it('używa tej samej skali tekstu co aplikacja pielgrzyma', () => {
    expect([...FONT_SCALES]).toEqual([50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150])
  })

  it('mapuje starą skalę na najbliższą nową', () => {
    expect(normalizeFontScale(112)).toBe(110)
    expect(normalizeFontScale(125)).toBe(120)
    expect(normalizeFontScale(137)).toBe(140)
  })

  it('czyta zapisane preferencje i normalizuje skalę', () => {
    localStorage.setItem(ADMIN_PREFS_KEY, JSON.stringify({ dark: true, fontScale: 137 }))

    expect(readAdminPrefs()).toEqual({ dark: true, fontScale: 140 })
  })

  it('stosuje skalę tekstu i motyw do dokumentu', () => {
    applyAdminTextScale(120)
    expect(document.documentElement.style.fontSize).toBe('120%')

    applyAdminTheme(false)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.backgroundColor).toBe('#D2D1CB')
  })
})
