import { describe, expect, it, vi } from 'vitest'
import {
  CloudflareAiClientError,
  createCloudflareProvider,
  prepareCloudflareMessages,
} from './cloudflareProvider'

async function collectChunks(stream: ReadableStream<unknown>): Promise<unknown[]> {
  const reader = stream.getReader()
  const out: unknown[] = []
  for (;;) {
    const step = await reader.read()
    if (step.done) break
    out.push(step.value)
  }
  return out
}

describe('cloudflareProvider (#481, #482)', () => {
  it('przycina historię do komunikatu systemowego i ostatnich 6 wiadomości', () => {
    const raw = [
      { role: 'system', content: 'Instrukcja' },
      ...Array.from({ length: 10 }, (_, idx) => ({
        role: idx % 2 === 0 ? 'user' : 'assistant',
        content: `Msg ${idx + 1}`,
      })),
    ]
    const trimmed = prepareCloudflareMessages(raw, 6)
    expect(trimmed).toHaveLength(7)
    expect(trimmed[0]).toEqual({ role: 'system', content: 'Instrukcja' })
    expect(trimmed[1]).toEqual({ role: 'user', content: 'Msg 5' })
    expect(trimmed[6]).toEqual({ role: 'assistant', content: 'Msg 10' })
  })

  it('odrzuca wywołanie bez próby połączenia, gdy urządzenie jest offline', async () => {
    const chatMock = vi.fn()
    const provider = createCloudflareProvider({
      client: { chat: chatMock },
      isOnline: () => false,
    })

    const { stream, response } = await provider.chat({
      model: 'cloudflare',
      messages: [{ role: 'user', content: 'Kiedy jest obiad?' }],
    })

    const chunks = (await collectChunks(stream)) as Array<{ type: string; error?: unknown }>
    expect(chatMock).not.toHaveBeenCalled()
    expect(chunks[0]?.type).toBe('error')
    expect(chunks[0]?.error).toBeInstanceOf(CloudflareAiClientError)
    expect((chunks[0]?.error as CloudflareAiClientError).code).toBe('OFFLINE')
    await expect(response).resolves.toEqual({ finishReason: 'error' })
  })

  it('mapuje odpowiedź HTTP 429 na kod RATE_LIMITED z opcją fallbacku', async () => {
    const chatMock = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'api_error', message: 'Limit wyczerpany', status: 429 },
    })
    const provider = createCloudflareProvider({
      client: { chat: chatMock },
      isOnline: () => true,
    })

    const { stream, response } = await provider.chat({
      model: 'cloudflare',
      messages: [{ role: 'user', content: 'Pytanie' }],
    })

    const chunks = (await collectChunks(stream)) as Array<{ type: string; error?: unknown }>
    expect(chunks[0]?.type).toBe('error')
    expect((chunks[0]?.error as CloudflareAiClientError).code).toBe('RATE_LIMITED')
    await expect(response).resolves.toEqual({ finishReason: 'error' })
  })

  it('emituje text-delta i finish przy poprawnej odpowiedzi z proxy PocketBase', async () => {
    const chatMock = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        text: 'Obiad jest o 13:00.',
        model: '@cf/google/gemma-4-26b-a4b-it',
      },
    })
    const provider = createCloudflareProvider({
      client: { chat: chatMock },
      isOnline: () => true,
    })

    const { stream, response } = await provider.chat({
      model: 'cloudflare',
      messages: [{ role: 'user', content: 'O której obiad?' }],
    })

    const chunks = await collectChunks(stream)
    expect(chunks).toEqual([
      { type: 'text-delta', text: 'Obiad jest o 13:00.' },
      { type: 'finish', finishReason: 'stop' },
    ])
    await expect(response).resolves.toEqual({ finishReason: 'stop' })
  })
})
