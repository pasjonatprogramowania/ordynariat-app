import { beforeEach, describe, expect, it } from 'vitest'
import { applyEarlyPrefs } from '../plugins/earlyTheme'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-font-scale')
  document.documentElement.style.fontSize = ''
  document.documentElement.style.backgroundColor = ''
})

describe('applyEarlyPrefs', () => {
  it('ustawia ciemny motyw i tło przed renderem', () => {
    localStorage.setItem('ordynariat:prefs', JSON.stringify({ dark: true, bigText: false }))

    applyEarlyPrefs()

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.backgroundColor).not.toBe('')
  })

  it('ustawia dużą skalę tekstu', () => {
    localStorage.setItem('ordynariat:prefs', JSON.stringify({ dark: false, bigText: true }))

    applyEarlyPrefs()

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.fontSize).toBe('118%')
  })

  it('nie rzuca przy uszkodzonym wpisie i wraca do preferencji systemowych', () => {
    localStorage.setItem('ordynariat:prefs', '{nie-json')

    expect(() => applyEarlyPrefs()).not.toThrow()
    expect(['light', 'dark']).toContain(document.documentElement.dataset.theme)
  })
})
