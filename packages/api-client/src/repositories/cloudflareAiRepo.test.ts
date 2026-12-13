import { describe, expect, it, vi } from 'vitest'
import { PocketBaseClient } from '../client'
import { CloudflareAiRepository } from './cloudflareAiRepo'

describe('CloudflareAiRepository (ADR-0080)', () => {
  it('pobiera status i konfigurację maskowaną bez surowego tokenu', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-admin' })
    const getSpy = vi.spyOn(client, 'get')
    getSpy.mockResolvedValueOnce({
      configured: true,
      enabled: true,
      chatModel: '@cf/google/gemma-4-26b-a4b-it',
      sttModel: '@cf/openai/whisper-large-v3-turbo',
      ocrModel: '@cf/google/gemma-4-26b-a4b-it',
    })
    const repo = new CloudflareAiRepository(client)
    const status = await repo.getStatus()
    expect(status.ok).toBe(true)
    if (status.ok) expect(status.data.enabled).toBe(true)

    getSpy.mockResolvedValueOnce({
      configured: true,
      enabled: true,
      accountId: '933951b8094a192aeba0cc314d0bcc63',
      apiTokenMasked: 'cf_****1234',
      apiTokenSource: 'db',
      chatModel: '@cf/google/gemma-4-26b-a4b-it',
      chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      sttModel: '@cf/openai/whisper-large-v3-turbo',
      ocrModel: '@cf/google/gemma-4-26b-a4b-it',
      updatedAt: '',
      apiToken: 'must-be-stripped',
    })
    const cfg = await repo.getAdminConfig()
    expect(cfg.ok).toBe(true)
    if (cfg.ok) {
      expect(cfg.data.apiTokenMasked).toBe('cf_****1234')
      expect('apiToken' in cfg.data).toBe(false)
    }
  })

  it('wywołuje PUT admin, POST chat/transcribe/ocr i mapuje błędy', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    const putSpy = vi.spyOn(client, 'put').mockResolvedValueOnce({
      configured: true,
      enabled: true,
      accountId: 'acc',
      apiTokenMasked: 'cf_****0000',
      apiTokenSource: 'db',
      chatModel: '@cf/google/gemma-4-26b-a4b-it',
      chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      sttModel: '@cf/openai/whisper-large-v3-turbo',
      ocrModel: '@cf/google/gemma-4-26b-a4b-it',
      updatedAt: 'now',
    })
    const repo = new CloudflareAiRepository(client)
    const upd = await repo.updateAdminConfig({
      enabled: true,
      accountId: 'acc',
      apiToken: 'cf_secret_0000',
      chatModel: '@cf/google/gemma-4-26b-a4b-it',
      chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      sttModel: '@cf/openai/whisper-large-v3-turbo',
      ocrModel: '@cf/google/gemma-4-26b-a4b-it',
    })
    expect(upd.ok).toBe(true)
    expect(putSpy).toHaveBeenCalledWith(
      '/api/ordynariat/admin/cloudflare-ai',
      expect.objectContaining({ enabled: true, accountId: 'acc' }),
    )

    const postSpy = vi.spyOn(client, 'post')
    postSpy.mockResolvedValueOnce({ text: 'Odpowiedź', model: '@cf/google/gemma-4-26b-a4b-it' })
    const chat = await repo.chat({ messages: [{ role: 'user', content: 'Cześć' }] })
    expect(chat.ok && chat.data.text).toBe('Odpowiedź')

    postSpy.mockRejectedValueOnce(new Error('network'))
    const err = await repo.ocr({ text: 'Bonjour', sourceLang: 'fr', targetLang: 'pl' })
    expect(err.ok).toBe(false)
  })
})
