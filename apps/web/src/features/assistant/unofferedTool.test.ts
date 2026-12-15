import { describe, expect, it } from 'vitest'
import { useChat, type ChatRequest, type ChatStreamChunk, type LLMProvider } from 'vue-llm'
import { assistantTools, rejectUnofferedToolCall } from './tools'

/** Dostawca z zaskryptowanymi rundami: każda runda to kolejna odpowiedź modelu. */
function scriptedProvider(rounds: ChatStreamChunk[][]) {
  const requests: ChatRequest[] = []
  const provider: LLMProvider = {
    id: 'scripted',
    supportsStreaming: true,
    validateConfig: () => undefined,
    chat: async (request) => {
      requests.push(request)
      const chunks = rounds.shift() ?? []
      const stream = new ReadableStream<ChatStreamChunk>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk)
          controller.close()
        },
      })
      return { stream, response: Promise.resolve({ finishReason: 'stop' }) }
    },
  }
  return { provider, requests }
}

describe('wywołanie narzędzia spoza zaoferowanej listy (#447)', () => {
  it('w trybie OpenRouter kończy się błędem w karcie i wynikiem-błędem dla modelu, nie wisi w pending', async () => {
    const { provider, requests } = scriptedProvider([
      [
        { type: 'tool-call-start', toolCallId: 'c1', toolName: 'find_nearby_points' },
        { type: 'tool-call-delta', toolCallId: 'c1', args: '{"category":"toaleta"}' },
        { type: 'tool-call-end', toolCallId: 'c1' },
        { type: 'finish', finishReason: 'tool-calls' },
      ],
      [
        { type: 'text-delta', text: 'Nie mam dostępu do lokalizacji.' },
        { type: 'finish', finishReason: 'stop' },
      ],
    ])
    const chat = useChat({
      provider,
      model: () => 'test-model',
      tools: assistantTools(false),
      onToolCall: rejectUnofferedToolCall,
    })

    await chat.sendMessage('Gdzie jest toaleta?')

    const call = chat.messages.value.flatMap((m) => m.parts).find((p) => p.type === 'tool-call')
    expect(call).toMatchObject({ toolName: 'find_nearby_points', state: 'error' })
    expect(JSON.stringify(requests[1]?.messages)).toContain('nie jest dostępne w tej rozmowie')
  })
})
