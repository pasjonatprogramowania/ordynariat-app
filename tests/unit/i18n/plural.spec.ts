/**
 * Polskie formy mnogie i formatowanie (T-13, ADR-0008 pkt 5-6).
 *
 * vue-i18n nie zna polskiej pluralizacji bez `pluralRules` (reguła domyślna
 * jest angielska) — ten test dowodzi poprawnych form dla 1, 2, 5, 22 i 25
 * na prawdziwym kluczu `songbook.count` z `apps/web/src/locales/pl.json`
 * oraz polskiego formatu daty (`d()`) i liczby (`n()`, przecinek dziesiętny).
 *
 * Patch do zgody (poza zakresem T-13): żeby widoki korzystały z tych form,
 * `apps/web/src/i18n/index.ts` i `apps/admin/src/i18n/index.ts` muszą dostać
 * `pluralRules: { pl: polishPluralRule }`, `datetimeFormats` i `numberFormats`
 * jak w tym teście — dziś mają tylko `locale` i `messages`.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import { polishDateTimeFormats, polishNumberFormats, polishPluralRule } from '@ordynariat/shared'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const webPl = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/locales/pl.json'), 'utf8')) as Record<
  string,
  unknown
>

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  fallbackLocale: 'pl',
  messages: {
    pl: {
      ...webPl,
      // Rzeczownik męski do sprawdzenia rodzaju (locale nie ma takiego klucza — patrz C2).
      __pluralProbe: {
        masculine: '1 uczestnik | {count} uczestników | {count} uczestników | {count} uczestników',
      },
    },
  },
  pluralRules: { pl: polishPluralRule },
  datetimeFormats: { pl: polishDateTimeFormats },
  numberFormats: { pl: polishNumberFormats },
})

const { t, d, n } = i18n.global

describe('i18n — polskie formy mnogie (T-13)', () => {
  it.each([
    [1, '1 pieśń'],
    [2, '2 pieśni'],
    [5, '5 pieśni'],
    [22, '22 pieśni'],
    [25, '25 pieśni'],
  ])('songbook.count dla %i to "%s"', (count, expected) => {
    expect(t('songbook.count', count)).toBe(expected)
  })

  it('rzeczownik męski: 1 uczestnik, 2/5 uczestników', () => {
    expect(t('__pluralProbe.masculine', 1)).toBe('1 uczestnik')
    expect(t('__pluralProbe.masculine', 2)).toBe('2 uczestników')
    expect(t('__pluralProbe.masculine', 5)).toBe('5 uczestników')
  })

  it('d() formatuje datę po polsku', () => {
    const formatted = d(new Date('2027-08-15T06:00:00Z'), 'short')
    expect(formatted).toMatch(/2027/)
    expect(formatted).toMatch(/15/)
  })

  it('n() używa przecinka dziesiętnego', () => {
    expect(n(1234.5, 'decimal')).toContain(',')
  })
})
