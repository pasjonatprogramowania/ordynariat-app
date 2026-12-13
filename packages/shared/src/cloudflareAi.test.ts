import { describe, expect, it } from 'vitest'
import {
  LOCAL_STT_MODELS,
  cloudflareAdminConfigSchema,
  encodePcm16WavBase64,
  resolveLocalSttModel,
  resolveTranscriptionProvider,
} from './cloudflareAi'

describe('cloudflareAi kontrakty i pomocniki (ADR-0080, #486)', () => {
  it('resolveTranscriptionProvider wybiera cloudflare domyślnie dla zalogowanych online przy konfiguracji', () => {
    expect(
      resolveTranscriptionProvider({
        isAuthenticated: true,
        isOnline: true,
        cloudflareAvailable: true,
        preference: 'auto',
      }),
    ).toBe('cloudflare')

    expect(
      resolveTranscriptionProvider({
        isAuthenticated: false,
        isOnline: true,
        cloudflareAvailable: true,
        preference: 'auto',
      }),
    ).toBe('local')

    expect(
      resolveTranscriptionProvider({
        isAuthenticated: true,
        isOnline: false,
        cloudflareAvailable: true,
        preference: 'auto',
      }),
    ).toBe('local')

    expect(
      resolveTranscriptionProvider({
        isAuthenticated: true,
        isOnline: true,
        cloudflareAvailable: false,
        preference: 'auto',
      }),
    ).toBe('local')

    expect(
      resolveTranscriptionProvider({
        isAuthenticated: true,
        isOnline: true,
        cloudflareAvailable: true,
        preference: 'local',
      }),
    ).toBe('local')
  })

  it('resolveLocalSttModel zwraca rozmiar i flagę pamięci, nieznane kieruje na fast', () => {
    expect(resolveLocalSttModel('fast')).toEqual(LOCAL_STT_MODELS.fast)
    expect(resolveLocalSttModel('accurate').modelId).toBe('onnx-community/whisper-small')
    expect(resolveLocalSttModel('precise').modelId).toBe('Xenova/whisper-medium')
    expect(resolveLocalSttModel('precise').requiresHighMemory).toBe(true)
    expect(resolveLocalSttModel('large').modelId).toBe('onnx-community/whisper-large-v3-turbo')
    expect(resolveLocalSttModel('largePlus').modelId).toBe('Xenova/whisper-large-v3')
    expect(resolveLocalSttModel('largePlus').estimatedRamMb).toBeGreaterThan(2000)
    expect(resolveLocalSttModel('other').size).toBe('fast')
  })

  it('cloudflareAdminConfigSchema nie zawiera surowego apiToken', () => {
    const parsed = cloudflareAdminConfigSchema.parse({
      configured: true,
      enabled: true,
      accountId: '933951b8094a192aeba0cc314d0bcc63',
      apiTokenMasked: 'cf_****1234',
      apiTokenSource: 'db',
      chatModel: '@cf/google/gemma-4-26b-a4b-it',
      chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      sttModel: '@cf/openai/whisper-large-v3-turbo',
      ocrModel: '@cf/google/gemma-4-26b-a4b-it',
      updatedAt: '2026-12-13',
      apiToken: 'should-be-stripped',
    })
    expect('apiToken' in parsed).toBe(false)
    expect(parsed.apiTokenMasked).toBe('cf_****1234')
  })

  it('encodePcm16WavBase64 buduje poprawny nagłówek RIFF/WAVE', () => {
    const b64 = encodePcm16WavBase64(new Float32Array([0, 0.5, -0.5]), 16000)
    const raw = Buffer.from(b64, 'base64')
    expect(raw.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(raw.subarray(8, 12).toString('ascii')).toBe('WAVE')
    expect(raw.length).toBe(44 + 6)
  })
})
