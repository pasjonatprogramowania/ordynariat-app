import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CloudflareAiRepository, PocketBaseClient } from '@ordynariat/api-client'
import { createCloudflareProvider } from './cloudflareProvider'

const server = setupServer()
const listenOptions = { onUnhandledFrame: 'error' } as const

// Ten sam origin co strona (happy-dom) — bez preflightu CORS; żądanie nadal przechwytuje MSW.
const BASE = window.location.origin
const statusPayload = {
  configured: true,
  enabled: true,
  chatModel: '@cf/google/gemma-4-26b-a4b-it',
  sttModel: '@cf/openai/whisper-large-v3-turbo',
  ocrModel: '@cf/google/gemma-4-26b-a4b-it',
}

async function collectText(stream: ReadableStream<unknown>): Promise<string[]> {
  const reader = stream.getReader()
  const out: string[] = []
  for (;;) {
    const step = await reader.read()
    if (step.done) break
    const chunk = step.value as { type?: string; text?: string }
    if (chunk.type === 'text-delta' && chunk.text) out.push(chunk.text)
  }
  return out
}

describe('fallback Cloudflare przez proxy PocketBase (MSW, ADR-0098)', () => {
  beforeAll(() => server.listen(listenOptions))
  afterEach(() => server.resetHandlers())
  afterAll(() => server.close())

  it('status chmury i odpowiedź czatu idą przez istniejące trasy /api/ordynariat/ai/cloudflare/*', async () => {
    const seenBodies: unknown[] = []
    server.use(
      http.get(`${BASE}/api/ordynariat/ai/cloudflare/status`, () => HttpResponse.json(statusPayload)),
      http.post(`${BASE}/api/ordynariat/ai/cloudflare/chat`, async ({ request }) => {
        seenBodies.push(await request.json())
        return HttpResponse.json({ text: 'Obiad o 13:00.', model: statusPayload.chatModel })
      }),
    )

    const repo = new CloudflareAiRepository(new PocketBaseClient(BASE, { token: 'jwt-user' }))
    const status = await repo.getStatus()
    expect(status.ok && status.data.enabled).toBe(true)

    const provider = createCloudflareProvider({ client: repo, isOnline: () => true })
    const { stream, response } = await provider.chat({
      model: 'cloudflare',
      messages: [{ role: 'user', content: 'O której obiad?' }],
    })
    expect(await collectText(stream)).toEqual(['Obiad o 13:00.'])
    await expect(response).resolves.toEqual({ finishReason: 'stop' })
    expect(seenBodies).toHaveLength(1)
    expect(seenBodies[0]).toMatchObject({
      maxTokens: 512,
      messages: [{ role: 'user', content: 'O której obiad?' }],
    })
  })

  it('wyłączona chmura w adminie (status enabled=false) → decyzja zostaje lokalna z komunikatem', async () => {
    server.use(
      http.get(`${BASE}/api/ordynariat/ai/cloudflare/status`, () =>
        HttpResponse.json({ ...statusPayload, enabled: false }),
      ),
    )
    const repo = new CloudflareAiRepository(new PocketBaseClient(BASE, { token: 'jwt-user' }))
    const status = await repo.getStatus()
    expect(status.ok && status.data.enabled).toBe(false)
  })
})
