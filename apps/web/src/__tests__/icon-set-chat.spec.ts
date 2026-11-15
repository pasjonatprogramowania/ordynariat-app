import { describe, expect, it } from 'vitest'
import { mapPilgrimIcon } from '@/icon-set'

/**
 * Ikony używane przez współdzielone komponenty czatu z `packages/ui`.
 * Aplikacja pielgrzyma ładuje wybrane glify SVG, więc brak wpisu = puste pole
 * (tak zniknęła ikona sprawdzania obecności).
 */
const CHAT_ICONS = [
  'mdi-account-check-outline',
  'mdi-camera',
  'mdi-check-circle',
  'mdi-close-circle-outline',
  'mdi-newspaper-plus',
  'mdi-printer',
  'mdi-qrcode',
  'mdi-qrcode-scan',
]

describe('ikonSet pielgrzyma - glify czatu', () => {
  for (const name of CHAT_ICONS) {
    it(`mapuje ${name} na SVG`, () => {
      const mapped = mapPilgrimIcon(name)
      expect(mapped?.icon).toBeTruthy()
      // @quasar/extras zwraca samą ścieżkę `d` (zaczyna się od M), nie cały <svg>.
      expect(mapped?.icon?.startsWith('M')).toBe(true)
    })
  }
})
