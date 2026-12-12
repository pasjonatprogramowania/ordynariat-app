import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_LOCAL_MODELS,
  DEFAULT_ASSISTANT_LOCAL_MODEL,
  assistantLocalModel,
  localModelLoadPlan,
  variantId,
} from './localModels'
import { VERIFIER_MODEL_ID } from './translatorVerifier'
import { parseAssistantSettings } from './assistant'

describe('modele lokalne asystenta', () => {
  it('trzy modele od najmniejszego; domyślny to dotychczasowy model weryfikatora', () => {
    expect(ASSISTANT_LOCAL_MODELS.map((m) => m.key)).toEqual(['small', 'standard', 'medium'])
    const sizes = ASSISTANT_LOCAL_MODELS.map((m) => m.sizeMb)
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes)
    expect(assistantLocalModel(DEFAULT_ASSISTANT_LOCAL_MODEL).repo).toBe(VERIFIER_MODEL_ID)
  })

  it('GPU z shader-f16: najpierw wariant GPU, potem WASM; bez GPU tylko WASM', () => {
    const small = assistantLocalModel('small')
    const plan = localModelLoadPlan(small, {
      hasF16WebGpu: true,
      cachedDtypes: new Set(),
      allowDownload: true,
    })
    expect(plan.map((v) => `${v.device}:${v.dtype}`)).toEqual(['webgpu:q4f16', 'wasm:q4'])
    const cpu = localModelLoadPlan(small, {
      hasF16WebGpu: false,
      cachedDtypes: new Set(),
      allowDownload: true,
    })
    expect(cpu.map((v) => v.dtype)).toEqual(['q4'])
  })

  it('te same wagi q4 na GPU i procesorze: awaria GPU nie blokuje procesora', () => {
    const medium = assistantLocalModel('medium')
    const input = { hasF16WebGpu: true, cachedDtypes: new Set(['q4'] as const), allowDownload: false }
    expect(localModelLoadPlan(medium, input).map(variantId)).toEqual(['webgpu:q4', 'wasm:q4'])
    const failedVariants = new Set(['webgpu:q4'])
    expect(localModelLoadPlan(medium, { ...input, failedVariants }).map(variantId)).toEqual(['wasm:q4'])
  })

  it('bez pobierania tylko warianty z cache, bez tych, które już zawiodły', () => {
    const standard = assistantLocalModel('standard')
    const input = { hasF16WebGpu: true, cachedDtypes: new Set(['q8'] as const), allowDownload: false }
    expect(localModelLoadPlan(standard, input).map((v) => v.dtype)).toEqual(['q8'])
    expect(localModelLoadPlan(standard, { ...input, failedVariants: new Set(['wasm:q8']) })).toEqual([])
  })

  it('ustawienia: brak lub zły wybór modelu daje domyślny, poprawny zostaje', () => {
    const base = { mode: 'local', apiKey: '', model: 'openrouter/auto', consentVersion: '' }
    expect(parseAssistantSettings(JSON.stringify(base)).localModel).toBe('standard')
    expect(parseAssistantSettings(JSON.stringify({ ...base, localModel: 'xxl' })).localModel).toBe('standard')
    expect(parseAssistantSettings(JSON.stringify({ ...base, localModel: 'medium' })).localModel).toBe(
      'medium',
    )
  })
})
