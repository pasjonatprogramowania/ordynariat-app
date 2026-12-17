// ADR-0093 (#470): rejestr wyłączalnych funkcji i mapowanie `groups.disabled_features`.
import { describe, expect, it } from 'vitest'
import { APP_FEATURE_IDS, isFeatureDisabled, parseDisabledFeatures } from './features.js'
import { disabledFeaturesSchema } from './featureSchemas.js'
import { toGroup, toRawGroup } from './mappers/index.js'

describe('APP_FEATURE_IDS', () => {
  it('zawiera wyłączalne zakładki i nie zawiera zakładek rdzeniowych', () => {
    expect(APP_FEATURE_IDS).toEqual(['msza', 'chat', 'nagrania', 'dysk', 'dokumenty'])
    for (const core of ['plan', 'modlitwy', 'spiewnik', 'mapa', 'zapis', 'moje-konto']) {
      expect(APP_FEATURE_IDS).not.toContain(core)
    }
  })
})

describe('disabledFeaturesSchema', () => {
  it('odrzuca funkcje usunięte w ADR-0103 (asystent, tłumacz)', () => {
    expect(disabledFeaturesSchema.safeParse(['asystent']).success).toBe(false)
    expect(disabledFeaturesSchema.safeParse(['tlumacz']).success).toBe(false)
  })

  it('przyjmuje znane funkcje i pustą listę', () => {
    expect(disabledFeaturesSchema.safeParse([]).success).toBe(true)
    expect(disabledFeaturesSchema.safeParse(['chat', 'msza']).success).toBe(true)
  })

  it('odrzuca zakładkę rdzeniową i nieznaną wartość', () => {
    expect(disabledFeaturesSchema.safeParse(['plan']).success).toBe(false)
    expect(disabledFeaturesSchema.safeParse(['x']).success).toBe(false)
  })
})

describe('isFeatureDisabled', () => {
  it('brak danych = funkcja włączona', () => {
    expect(isFeatureDisabled(undefined, 'chat')).toBe(false)
    expect(isFeatureDisabled([], 'chat')).toBe(false)
  })

  it('wyłączona tylko funkcja z listy; zakładka spoza rejestru nigdy', () => {
    expect(isFeatureDisabled(['chat'], 'chat')).toBe(true)
    expect(isFeatureDisabled(['chat'], 'msza')).toBe(false)
    expect(isFeatureDisabled(['chat'], 'plan')).toBe(false)
  })
})

describe('toGroup / toRawGroup: disabled_features', () => {
  it('mapuje listę wyłączonych funkcji; brak pola = pusta lista', () => {
    const withFlags = toGroup({ id: 'g1', pilgrimage: 'p1', name: 'A', disabled_features: ['chat'] })
    expect(withFlags.ok && withFlags.data.disabledFeatures).toEqual(['chat'])
    const without = toGroup({ id: 'g1', pilgrimage: 'p1', name: 'A' })
    expect(without.ok && without.data.disabledFeatures).toEqual([])
  })

  it('pomija nieznane wartości z serwera zamiast odrzucać cały rekord', () => {
    const group = toGroup({ id: 'g1', pilgrimage: 'p1', name: 'A', disabled_features: ['chat', 'stara'] })
    expect(group.ok && group.data.disabledFeatures).toEqual(['chat'])
  })

  it('wysyła pustą listę (ponowne włączenie wszystkich funkcji)', () => {
    expect(toRawGroup({ disabledFeatures: [] })).toEqual({ disabled_features: [] })
    expect(toRawGroup({ name: 'A' })).toEqual({ name: 'A' })
  })
})

describe('parseDisabledFeatures', () => {
  it('przyjmuje pustą listę i znane identyfikatory', () => {
    expect(parseDisabledFeatures([])).toEqual([])
    expect(parseDisabledFeatures(['chat', 'msza'])).toEqual(['chat', 'msza'])
  })
  it('NEGATYWNY: odrzuca zakładki rdzeniowe, nieznane wartości i nie-tablice', () => {
    expect(parseDisabledFeatures(['plan'])).toBeNull()
    expect(parseDisabledFeatures(['chat', 1])).toBeNull()
    expect(parseDisabledFeatures('chat')).toBeNull()
    expect(parseDisabledFeatures(null)).toBeNull()
  })
})
