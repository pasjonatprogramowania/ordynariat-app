import { afterEach, describe, expect, it, vi } from 'vitest'
import { OPENROUTER_CHAT_URL, createOpenRouterProvider } from './provider'

describe('dostawca OpenRouter (ADR-0064 pkt 2)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('wysyła rozmowę wprost do OpenRoutera z kluczem użytkownika', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('data: [DONE]\n\n', { status: 200 }))
    const provider = createOpenRouterProvider('sk-or-test')
    provider.validateConfig?.()
    await provider.chat({ model: 'openrouter/auto', messages: [{ role: 'user', content: 'Cześć' }] })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(OPENROUTER_CHAT_URL)
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-or-test')
    expect(JSON.parse(String(init.body)).model).toBe('openrouter/auto')
  })
})
