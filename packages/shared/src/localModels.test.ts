import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_LOCAL_MODELS,
  DEFAULT_ASSISTANT_LOCAL_MODEL,
  DEFAULT_LOCAL_MT_MODEL,
  DEFAULT_LOCAL_OCR_MODEL,
  DEFERRED_LOCAL_MODELS,
  LOCAL_MT_MODELS,
  LOCAL_OCR_MODELS,
  assessModelCompatibility,
  assistantLocalModel,
  fallbackAssistantModelKey,
  fallbackMtModelKey,
  fallbackOcrModelKey,
  fallbackSttSize,
  isLocalModelSupported,
  isOomOrGpuError,
  localModelLoadPlan,
  localMtModel,
  localOcrModel,
  toNllbLangCode,
  variantId,
} from './localModels'
import { VERIFIER_MODEL_ID } from './translatorVerifier'
import { parseAssistantSettings } from './assistant'

describe('modele lokalne asystenta i rozszerzenia ONNX (#484, ADR-0083)', () => {
  it('zachowuje Mały/Mały+/Średni i dodaje Średni+, Duży oraz Duży+ bez zastępowania istniejących', () => {
    expect(ASSISTANT_LOCAL_MODELS.map((m) => m.key)).toEqual([
      'small',
      'standard',
      'medium',
      'mediumPlus',
      'large',
      'largePlus',
    ])
    const sizes = ASSISTANT_LOCAL_MODELS.map((m) => m.sizeMb)
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes)
    expect(assistantLocalModel(DEFAULT_ASSISTANT_LOCAL_MODEL).repo).toBe(VERIFIER_MODEL_ID)
    expect(assistantLocalModel('mediumPlus').repo).toBe('onnx-community/Qwen3.5-2B-ONNX')
    expect(assistantLocalModel('large').repo).toBe('onnx-community/Qwen3-4B-Instruct-2507-ONNX')
    expect(assistantLocalModel('largePlus').repo).toBe('onnx-community/gemma-4-E4B-it-ONNX')
  })

  it('każdy model w rejestrze ma komplet metadanych i shardy < 2048 MB', () => {
    for (const model of [...ASSISTANT_LOCAL_MODELS, ...LOCAL_OCR_MODELS, ...LOCAL_MT_MODELS]) {
      expect(model.repo).toMatch(/^[\w.-]+\/[\w.-]+$/)
      expect(model.sizeMb).toBeGreaterThan(0)
      expect(model.estimatedRamMb).toBeGreaterThanOrEqual(model.sizeMb)
      expect(model.maxShardMb).toBeLessThan(2048)
      expect(['webgpu', 'wasm']).toContain(model.recommendedBackend)
      expect(['none', 'medium', 'high']).toContain(model.warningLevel)
      expect(model.license.length).toBeGreaterThan(0)
      expect(model.supportedPipeline.length).toBeGreaterThan(0)
    }
  })

  it('rejestry OCR i MT zachowują domyślne warianty oraz dodają Duży i Duży+', () => {
    expect(LOCAL_OCR_MODELS.map((m) => m.key)).toEqual(['standard', 'large', 'largePlus'])
    expect(localOcrModel(DEFAULT_LOCAL_OCR_MODEL).repo).toBe('llamaindex/OCRia-nano-1')
    expect(localOcrModel('large').repo).toBe('onnx-community/Florence-2-large-ft')
    expect(localOcrModel('largePlus').repo).toBe('onnx-community/Qwen2-VL-2B-Instruct')

    expect(LOCAL_MT_MODELS.map((m) => m.key)).toEqual(['standard', 'large', 'largePlus'])
    expect(localMtModel(DEFAULT_LOCAL_MT_MODEL).repo).toBe('Xenova/m2m100_418M')
    expect(localMtModel('large').repo).toBe('Xenova/nllb-200-distilled-600M')
    expect(localMtModel('largePlus').repo).toBe('nssim516/nllb-200-distilled-1.3B-ONNX')
    expect(toNllbLangCode('pl')).toBe('pol_Latn')
    expect(toNllbLangCode('fr')).toBe('fra_Latn')
    expect(toNllbLangCode('uk')).toBe('ukr_Cyrl')
  })

  it('zapisuje decyzje „odłożyć” dla Bielika 4.5B (>2 GiB) oraz Nemotron i Qwen3-ASR', () => {
    const repos = DEFERRED_LOCAL_MODELS.map((entry) => entry.repo)
    expect(repos).toContain('jglowa/Bielik-4.5B-v3.0-Instruct-ONNX-INT4')
    expect(repos).toContain('onnx-community/nemotron-3.5-asr-streaming-0.6b-onnx-int4')
    expect(repos).toContain('andrewleech/qwen3-asr-0.6b-onnx')
    expect(DEFERRED_LOCAL_MODELS.every((e) => e.decision === 'defer' && e.reason.length > 20)).toBe(true)
  })

  it('assessModelCompatibility ostrzega na telefonie, przy małym RAM i bez WebGPU', () => {
    const largePlus = assistantLocalModel('largePlus')
    const onDesktopGpu = assessModelCompatibility(largePlus, {
      hasWebGpu: true,
      hasF16WebGpu: true,
      deviceMemoryGb: 16,
      isMobile: false,
    })
    expect(onDesktopGpu.level).toBe('caution')
    expect(onDesktopGpu.reasons).not.toContain('mobile')

    const onMobileLowRam = assessModelCompatibility(largePlus, {
      hasWebGpu: false,
      hasF16WebGpu: false,
      deviceMemoryGb: 4,
      isMobile: true,
    })
    expect(onMobileLowRam.level).toBe('warning')
    expect(onMobileLowRam.reasons).toEqual(
      expect.arrayContaining(['mobile', 'no-webgpu', 'low-memory', 'slow-wasm']),
    )

    const standardOnMobile = assessModelCompatibility(assistantLocalModel('standard'), {
      hasWebGpu: false,
      hasF16WebGpu: false,
      deviceMemoryGb: 4,
      isMobile: true,
    })
    expect(standardOnMobile.level).toBe('ok')
    expect(standardOnMobile.reasons).toEqual([])
  })

  it('Bielik 1.5B (medium): ostrzega przy małej pamięci i na iOS, gdzie karta ma ok. 2 GB (#462)', () => {
    const medium = assistantLocalModel('medium')
    const gpu = { hasWebGpu: true, hasF16WebGpu: true, isMobile: true }
    expect(assessModelCompatibility(medium, { ...gpu, deviceMemoryGb: 2 }).reasons).toContain('low-memory')
    expect(assessModelCompatibility(medium, { ...gpu, deviceMemoryGb: 4 }).reasons).not.toContain(
      'low-memory',
    )
    expect(assessModelCompatibility(medium, { ...gpu, deviceMemoryGb: 8 }).reasons).not.toContain(
      'low-memory',
    )
    // Firefox i Safari poza iOS nie podają deviceMemory — na telefonie przyjmujemy ostrożny budżet.
    expect(assessModelCompatibility(medium, gpu).reasons).toContain('low-memory')
    // Na desktopie nieznany deviceMemory nie wywołuje ostrzeżenia o małej pamięci.
    expect(assessModelCompatibility(medium, { ...gpu, isMobile: false }).reasons).not.toContain('low-memory')
    // Safari nie podaje deviceMemory, a limit pamięci karty na iOS to ok. 2 GB (ORT #33793).
    const onIos = assessModelCompatibility(medium, { ...gpu, isIos: true })
    expect(onIos.level).toBe('warning')
    expect(onIos.reasons).toContain('low-memory')
    // Mocny iPhone nie zmienia limitu karty.
    expect(assessModelCompatibility(medium, { ...gpu, isIos: true, deviceMemoryGb: 8 }).reasons).toContain(
      'low-memory',
    )
    // Standard (domyślny) zostaje bez ostrzeżeń również na iOS.
    expect(assessModelCompatibility(assistantLocalModel('standard'), { ...gpu, isIos: true }).level).toBe(
      'ok',
    )
  })

  it('wykrywa błędy OOM / WebGPU i wskazuje bezpieczny model awaryjny', () => {
    expect(isOomOrGpuError(new RangeError('Array buffer allocation failed'))).toBe(true)
    expect(isOomOrGpuError(new Error('WebGPU createBuffer out of memory'))).toBe(true)
    expect(isOomOrGpuError(new Error('Network offline'))).toBe(false)
    expect(fallbackAssistantModelKey('largePlus')).toBe('standard')
    expect(fallbackSttSize('largePlus')).toBe('fast')
    expect(fallbackOcrModelKey('largePlus')).toBe('standard')
    expect(fallbackMtModelKey('large')).toBe('standard')
  })

  it('GPU z shader-f16: najpierw wariant GPU, potem WASM; bez GPU tylko WASM', () => {
    const standard = assistantLocalModel('standard')
    const plan = localModelLoadPlan(standard, {
      hasF16WebGpu: true,
      cachedDtypes: new Set(),
      allowDownload: true,
    })
    expect(plan.map(variantId)).toEqual(['webgpu:q4f16', 'wasm:q8'])
    const cpu = localModelLoadPlan(standard, {
      hasF16WebGpu: false,
      cachedDtypes: new Set(),
      allowDownload: true,
    })
    expect(cpu.map(variantId)).toEqual(['wasm:q8'])
  })

  it('mały Qwen (#460) działa tylko na WebGPU z shader-f16: bez f16 nie ma planu, także z cache', () => {
    const small = assistantLocalModel('small')
    expect(small.requiresF16WebGpu).toBe(true)
    expect(
      localModelLoadPlan(small, { hasF16WebGpu: false, cachedDtypes: new Set(), allowDownload: true }),
    ).toEqual([])
    expect(
      localModelLoadPlan(small, { hasF16WebGpu: false, cachedDtypes: new Set(['q4']), allowDownload: false }),
    ).toEqual([])
    expect(
      localModelLoadPlan(small, { hasF16WebGpu: true, cachedDtypes: new Set(), allowDownload: true }).map(
        variantId,
      ),
    ).toEqual(['webgpu:q4f16'])
  })

  it('mały Qwen po awarii GPU nie wraca do WASM (GatherBlockQuantized), plan jest pusty', () => {
    const small = assistantLocalModel('small')
    const input = {
      hasF16WebGpu: true,
      cachedDtypes: new Set<'q4f16' | 'q4'>(),
      allowDownload: true,
      failedVariants: new Set(['webgpu:q4f16']),
    }
    expect(localModelLoadPlan(small, input)).toEqual([])
  })

  it('isLocalModelSupported: mały Qwen wymaga shader-f16, standard działa też bez WebGPU', () => {
    expect(isLocalModelSupported(assistantLocalModel('small'), { hasF16WebGpu: false })).toBe(false)
    expect(isLocalModelSupported(assistantLocalModel('small'), { hasF16WebGpu: true })).toBe(true)
    expect(isLocalModelSupported(assistantLocalModel('standard'), { hasF16WebGpu: false })).toBe(true)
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

  it('ustawienia: brak lub zły wybór modelu daje domyślny, poprawne warianty (w tym duże) zostają', () => {
    const base = { mode: 'local', apiKey: '', model: 'openrouter/auto', consentVersion: '' }
    expect(parseAssistantSettings(JSON.stringify(base)).localModel).toBe('standard')
    expect(parseAssistantSettings(JSON.stringify({ ...base, localModel: 'xxl' })).localModel).toBe('standard')
    expect(parseAssistantSettings(JSON.stringify({ ...base, localModel: 'medium' })).localModel).toBe(
      'medium',
    )
    expect(parseAssistantSettings(JSON.stringify({ ...base, localModel: 'largePlus' })).localModel).toBe(
      'largePlus',
    )
  })
})
