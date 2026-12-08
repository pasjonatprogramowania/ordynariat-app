/** Wysokość mapy w procentach (#366) - zakres 30-90, domyślnie 60, zapis w prefs. */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('quasar', () => ({
  Dark: { set: vi.fn() },
  setCssVar: vi.fn(),
}))

import { clampMapHeight, useUiStore } from '../ui'

const PREFS_KEY = 'ordynariat:prefs'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('clampMapHeight', () => {
  it.each([
    [40, 40],
    [30, 30],
    [90, 90],
    [12, 30],
    [150, 90],
    [Number.NaN, 60],
    [undefined, 60],
    ['abc', 60],
  ])('clampMapHeight(%s) zwraca %s', (input, expected) => {
    expect(clampMapHeight(input)).toBe(expected)
  })
})

describe('ui mapHeight', () => {
  it('bez zapisanych preferencji wysokość mapy wynosi 60%', () => {
    expect(useUiStore().mapHeight).toBe(60)
  })

  it('odczytuje zapisaną wysokość z localStorage', () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ dark: false, fontScale: 100, locale: 'pl', mapHeight: 45 }),
    )
    expect(useUiStore().mapHeight).toBe(45)
  })

  it('przycina wartość spoza zakresu odczytaną z localStorage', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ fontScale: 100, mapHeight: 150 }))
    expect(useUiStore().mapHeight).toBe(90)
  })

  it('starsze prefs bez mapHeight dostają domyślne 60%, a nie undefined', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ fontScale: 110 }))
    expect(useUiStore().mapHeight).toBe(60)
  })

  it('nieliczbowa wartość w prefs wraca do 60%', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ mapHeight: 'duża' }))
    expect(useUiStore().mapHeight).toBe(60)
  })

  it('setMapHeight przycina wartość i zapisuje ją w localStorage', () => {
    const ui = useUiStore()
    ui.setMapHeight(120)
    expect(ui.mapHeight).toBe(90)
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({ mapHeight: 90 })
  })

  it('setMapHeight nie nadpisuje innych preferencji (motyw, rozmiar tekstu)', () => {
    const ui = useUiStore()
    ui.setFontScale(130)
    ui.setMapHeight(40)
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({
      fontScale: 130,
      mapHeight: 40,
    })
  })
})
