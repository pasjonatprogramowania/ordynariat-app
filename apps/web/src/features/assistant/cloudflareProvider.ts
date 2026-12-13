import type { ChatResponse, ChatStreamChunk, LLMProvider } from 'vue-llm'
import { toAssistantChatMessages } from '@ordynariat/shared'
import type { CloudflareAiRepository } from '@ordynariat/api-client'

export type CloudflareChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type CloudflareProviderErrorCode =
  'OFFLINE' | 'RATE_LIMITED' | 'AUTH_REQUIRED' | 'UNCONFIGURED' | 'UNKNOWN'

export class CloudflareAiClientError extends Error {
  readonly code: CloudflareProviderErrorCode
  readonly status?: number

  constructor(code: CloudflareProviderErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'CloudflareAiClientError'
    this.code = code
    this.status = status
  }
}

export interface CreateCloudflareProviderOptions {
  client: Pick<CloudflareAiRepository, 'chat'>
  isOnline?: () => boolean
  maxHistoryMessages?: number
  maxTokens?: number
}

const DEFAULT_HISTORY_LIMIT = 6
const DEFAULT_MAX_TOKENS = 512

/**
 * Przycina historię rozmowy przed wysłaniem do Cloudflare Workers AI (#481):
 * zachowuje komunikat systemowy i ostatnie N wiadomości, co ogranicza zużycie Neuronów.
 */
export function prepareCloudflareMessages(
  rawMessages: Parameters<typeof toAssistantChatMessages>[0],
  maxHistoryMessages = DEFAULT_HISTORY_LIMIT,
): CloudflareChatMessage[] {
  const normalized = toAssistantChatMessages(rawMessages)
  const systemMessages: CloudflareChatMessage[] = []
  const conversation: CloudflareChatMessage[] = []

  for (const msg of normalized) {
    const content = msg.content.trim()
    if (!content) continue
    if (msg.role === 'system') {
      systemMessages.push({ role: 'system', content })
    } else if (msg.role === 'user' || msg.role === 'assistant') {
      conversation.push({ role: msg.role, content })
    }
  }

  const trimmed =
    maxHistoryMessages > 0 && conversation.length > maxHistoryMessages
      ? conversation.slice(-maxHistoryMessages)
      : conversation

  const firstSystem = systemMessages[0]
  return firstSystem ? [firstSystem, ...trimmed] : trimmed
}

function mapFailureError(status: number | undefined, message: string): CloudflareAiClientError {
  if (status === 429) {
    return new CloudflareAiClientError(
      'RATE_LIMITED',
      message || 'Dzienny limit Cloudflare AI został wyczerpany. Przełącz na model w telefonie.',
      429,
    )
  }
  if (status === 401) {
    return new CloudflareAiClientError(
      'AUTH_REQUIRED',
      'Zaloguj się ponownie, aby korzystać z Cloudflare AI.',
      401,
    )
  }
  if (status === 503 || status === 403) {
    return new CloudflareAiClientError(
      'UNCONFIGURED',
      message || 'Cloudflare AI nie jest obecnie włączone przez administratora.',
      status,
    )
  }
  return new CloudflareAiClientError(
    'UNKNOWN',
    message || 'Nie udało się uzyskać odpowiedzi z Cloudflare AI.',
    status,
  )
}

/**
 * Dostawca `vue-llm` wywołujący serwerowe proxy PocketBase `/api/ordynariat/ai/cloudflare/chat`.
 * Klucz Cloudflare nigdy nie trafia do przeglądarki (#482).
 */
export function createCloudflareProvider(options: CreateCloudflareProviderOptions): LLMProvider {
  const isOnline =
    options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const maxHistory = options.maxHistoryMessages ?? DEFAULT_HISTORY_LIMIT
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS

  return {
    id: 'cloudflare',
    supportsStreaming: true,
    validateConfig() {},
    async chat(request) {
      let finish: (r: ChatResponse) => void = () => {}
      const response = new Promise<ChatResponse>((resolve) => {
        finish = resolve
      })

      const stream = new ReadableStream<ChatStreamChunk>({
        start(controller) {
          let closed = false
          const closeWith = (chunk: ChatStreamChunk, finishReason: ChatResponse['finishReason']) => {
            if (closed) return
            closed = true
            controller.enqueue(chunk)
            controller.close()
            finish({ finishReason })
          }

          if (!isOnline()) {
            closeWith(
              {
                type: 'error',
                error: new CloudflareAiClientError(
                  'OFFLINE',
                  'Brak połączenia z internetem. Cloudflare AI wymaga sieci.',
                ),
              },
              'error',
            )
            return
          }

          const messages = prepareCloudflareMessages(request.messages, maxHistory)
          if (messages.length === 0) {
            closeWith(
              {
                type: 'error',
                error: new CloudflareAiClientError('UNKNOWN', 'Brak treści wiadomości do wysłania.'),
              },
              'error',
            )
            return
          }

          void options.client
            .chat({ messages, maxTokens }, request.signal)
            .then((result) => {
              if (closed) return
              if (!result.ok) {
                closeWith(
                  {
                    type: 'error',
                    error: mapFailureError(result.error.status, result.error.message),
                  },
                  'error',
                )
                return
              }
              const reply = result.data.text || ''
              if (reply) controller.enqueue({ type: 'text-delta', text: reply })
              closeWith({ type: 'finish', finishReason: 'stop' }, 'stop')
            })
            .catch((err: unknown) => {
              if (closed) return
              const message = err instanceof Error ? err.message : 'Błąd połączenia z Cloudflare AI.'
              closeWith({ type: 'error', error: new CloudflareAiClientError('UNKNOWN', message) }, 'error')
            })
        },
      })

      return { stream, response }
    },
  }
}
