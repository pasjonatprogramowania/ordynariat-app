import type { ChatResponse, ChatStreamChunk, LLMProvider } from 'vue-llm'
import {
  toAssistantChatMessages,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'

/** Kanał do workera tłumacza (wspólny Qwen3); `listen` zwraca funkcję odpięcia. */
export interface AssistantPort {
  post(message: TranslatorWorkerRequest): void
  listen(handler: (message: TranslatorWorkerResponse) => void): () => void
}

/** Limit odpowiedzi modelu lokalnego: telefon generuje kilka tokenów na sekundę. */
const MAX_NEW_TOKENS = 512

let seq = 0

/**
 * Dostawca `vue-llm` nad Web Workerem (ADR-0064 pkt 2): rozmowa nie opuszcza urządzenia.
 * Fragmenty `assistant-delta` stają się `text-delta`, Stop wysyła `assistant-stop`.
 */
export function createLocalProvider(port: AssistantPort): LLMProvider {
  return {
    id: 'local',
    supportsStreaming: true,
    validateConfig() {},
    async chat(request) {
      const id = `a${Date.now().toString(36)}-${++seq}`
      let finish: (r: ChatResponse) => void = () => {}
      const response = new Promise<ChatResponse>((resolve) => (finish = resolve))
      let unlisten: () => void = () => {}
      const stream = new ReadableStream<ChatStreamChunk>({
        start(controller) {
          let closed = false
          const close = (last: ChatStreamChunk) => {
            if (closed) return
            closed = true
            unlisten()
            controller.enqueue(last)
            controller.close()
            finish({ finishReason: last.type === 'error' ? 'error' : 'stop' })
          }
          unlisten = port.listen((msg) => {
            if (!('id' in msg) || msg.id !== id) return
            if (msg.type === 'assistant-delta') controller.enqueue({ type: 'text-delta', text: msg.text })
            else if (msg.type === 'assistant-done') close({ type: 'finish', finishReason: 'stop' })
            else if (msg.type === 'assistant-error') close({ type: 'error', error: new Error(msg.message) })
          })
          request.signal?.addEventListener('abort', () => {
            if (closed) return
            port.post({ type: 'assistant-stop', id })
            close({ type: 'finish', finishReason: 'stop' })
          })
        },
      })
      port.post({
        type: 'assistant-chat',
        id,
        messages: toAssistantChatMessages(request.messages),
        maxNewTokens: MAX_NEW_TOKENS,
      })
      return { stream, response }
    },
  }
}
