import { describe, expect, it } from 'vitest'
import type { ChatStreamChunk } from 'vue-llm'
import type { TranslatorWorkerRequest, TranslatorWorkerResponse } from '@ordynariat/shared'
import { createLocalProvider, type AssistantPort } from './localProvider'

/** Port workera w pamięci: zapisuje żądania, pozwala wysłać odpowiedź. */
function fakePort() {
  const sent: TranslatorWorkerRequest[] = []
  const listeners = new Set<(msg: TranslatorWorkerResponse) => void>()
  const port: AssistantPort = {
    post: (msg) => void sent.push(msg),
    listen: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  const emit = (msg: TranslatorWorkerResponse) => listeners.forEach((fn) => fn(msg))
  return { port, sent, emit, listeners }
}

async function readAll(stream: ReadableStream<ChatStreamChunk>): Promise<ChatStreamChunk[]> {
  const out: ChatStreamChunk[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return out
    out.push(value)
  }
}

describe('dostawca lokalny nad workerem (ADR-0064 pkt 2)', () => {
  it('wysyła rozmowę do workera i zamienia fragmenty na strumień tekstu', async () => {
    const { port, sent, emit, listeners } = fakePort()
    const provider = createLocalProvider(port)
    const result = await provider.chat({
      model: 'local',
      messages: [
        { role: 'system', content: 'Krótko.' },
        { role: 'user', content: [{ type: 'text', text: 'Kiedy msza?' }] },
      ],
    })
    const req = sent[0]
    expect(req).toMatchObject({
      type: 'assistant-chat',
      messages: [
        { role: 'system', content: 'Krótko.' },
        { role: 'user', content: 'Kiedy msza?' },
      ],
    })
    const id = req?.type === 'assistant-chat' ? req.id : ''
    emit({ type: 'assistant-delta', id: 'inna-rozmowa', text: 'obce' })
    emit({ type: 'assistant-delta', id, text: 'Msza ' })
    emit({ type: 'assistant-delta', id, text: 'o 9:00.' })
    emit({ type: 'assistant-done', id })
    const chunks = await readAll(result.stream)
    expect(
      chunks.filter((c) => c.type === 'text-delta').map((c) => (c.type === 'text-delta' ? c.text : '')),
    ).toEqual(['Msza ', 'o 9:00.'])
    expect(chunks.at(-1)).toEqual({ type: 'finish', finishReason: 'stop' })
    await expect(result.response).resolves.toEqual({ finishReason: 'stop' })
    expect(listeners.size).toBe(0)
  })

  it('błąd workera kończy strumień błędem z komunikatem dla człowieka', async () => {
    const { port, sent, emit } = fakePort()
    const result = await createLocalProvider(port).chat({
      model: 'local',
      messages: [{ role: 'user', content: 'x' }],
    })
    const id = sent[0]?.type === 'assistant-chat' ? sent[0].id : ''
    emit({ type: 'assistant-error', id, code: 'NOT_DOWNLOADED', message: 'Najpierw pobierz model.' })
    const chunks = await readAll(result.stream)
    const last = chunks.at(-1)
    expect(last?.type).toBe('error')
    expect(last?.type === 'error' ? last.error.message : '').toBe('Najpierw pobierz model.')
  })

  it('przerwanie (Stop) wysyła assistant-stop i zamyka strumień', async () => {
    const { port, sent } = fakePort()
    const abort = new AbortController()
    const result = await createLocalProvider(port).chat({
      model: 'local',
      messages: [{ role: 'user', content: 'x' }],
      signal: abort.signal,
    })
    const id = sent[0]?.type === 'assistant-chat' ? sent[0].id : ''
    abort.abort()
    expect(sent[1]).toEqual({ type: 'assistant-stop', id })
    const chunks = await readAll(result.stream)
    expect(chunks.at(-1)).toEqual({ type: 'finish', finishReason: 'stop' })
  })

  it('Stop po zakończonej odpowiedzi nic nie wysyła i nie rzuca', async () => {
    const { port, sent, emit } = fakePort()
    const abort = new AbortController()
    const result = await createLocalProvider(port).chat({
      model: 'local',
      messages: [{ role: 'user', content: 'x' }],
      signal: abort.signal,
    })
    const id = sent[0]?.type === 'assistant-chat' ? sent[0].id : ''
    emit({ type: 'assistant-done', id })
    expect(() => abort.abort()).not.toThrow()
    expect(sent).toHaveLength(1)
    expect((await readAll(result.stream)).at(-1)).toEqual({ type: 'finish', finishReason: 'stop' })
  })

  it('narzędzia z żądania trafiają do workera jako definicje funkcji (ADR-0077)', async () => {
    const { port, sent } = fakePort()
    await createLocalProvider(port).chat({
      model: 'local',
      messages: [{ role: 'user', content: 'Co dziś?' }],
      tools: [
        { name: 'today_plan', description: 'Plan dnia.', parameters: { type: 'object', properties: {} } },
      ],
    })
    expect(sent[0]).toMatchObject({
      type: 'assistant-chat',
      tools: [{ type: 'function', function: { name: 'today_plan', description: 'Plan dnia.' } }],
    })
  })

  it('wywołanie narzędzia idzie do vue-llm jako fragmenty narzędzia, a odpowiedź kończy się tool-calls', async () => {
    const { port, sent, emit } = fakePort()
    const result = await createLocalProvider(port).chat({
      model: 'local',
      messages: [{ role: 'user', content: 'Gdzie toaleta?' }],
    })
    const id = sent[0]?.type === 'assistant-chat' ? sent[0].id : ''
    emit({
      type: 'assistant-tool-call',
      id,
      toolCallId: `${id}-0`,
      name: 'find_nearby_points',
      args: { category: 'toaleta' },
    })
    emit({ type: 'assistant-done', id })
    const chunks = await readAll(result.stream)
    expect(chunks).toEqual([
      { type: 'tool-call-start', toolCallId: `${id}-0`, toolName: 'find_nearby_points' },
      { type: 'tool-call-delta', toolCallId: `${id}-0`, args: '{"category":"toaleta"}' },
      { type: 'tool-call-end', toolCallId: `${id}-0` },
      { type: 'finish', finishReason: 'tool-calls' },
    ])
    await expect(result.response).resolves.toEqual({ finishReason: 'tool-calls' })
  })
})
