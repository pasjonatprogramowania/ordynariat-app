import {
  visibleAssistantText,
  type AssistantChatMessage,
  type AssistantErrorCode,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'

/** Przerwanie jednej odpowiedzi; adapter w workerze podpina pod nie kryterium zatrzymania. */
export interface RunStop {
  readonly interrupted: boolean
  onInterrupt?: () => void
}

/** Generowanie na modelu: `onText` dostaje surowe fragmenty, kończy się po EOS, limicie albo przerwaniu. */
export type AssistantGenerator = (
  messages: AssistantChatMessage[],
  options: { maxNewTokens: number; onText: (text: string) => void; stopping: RunStop },
) => Promise<void>

export interface AssistantRunnerDeps {
  load(): Promise<AssistantGenerator>
  post(message: TranslatorWorkerResponse): void
  classify(error: unknown): AssistantErrorCode
}

const ASSISTANT_ERRORS: Record<AssistantErrorCode, string> = {
  NOT_DOWNLOADED: 'Model asystenta nie jest pobrany na tym urządzeniu. Pobierz go na ekranie asystenta.',
  RUNTIME_FAILED: 'Model asystenta nie działa na tym urządzeniu.',
  RUNTIME_ERROR: 'Model lokalny przerwał odpowiedź. Spróbuj ponownie albo użyj OpenRoutera.',
}

// Znaczniki czatu Qwen3 (`<|im_end|>` itd.): dekodujemy bez `skip_special_tokens`, żeby `</think>` przetrwał.
const SPECIAL_TOKENS = /<\|[^|>]*\|>/g

/**
 * Odpowiedzi asystenta w workerze (ADR-0064 pkt 2): jedna generacja naraz na wspólnym Qwen3,
 * Stop działa także przed startem (w trakcie ładowania), a każda odpowiedź kończy się
 * `assistant-done` albo `assistant-error` z jej id — strumień w UI nigdy nie wisi.
 */
export function createAssistantRunner(deps: AssistantRunnerDeps) {
  const stops = new Map<string, { interrupted: boolean; onInterrupt?: () => void }>()
  let queue: Promise<void> = Promise.resolve()

  const run = async (id: string, messages: AssistantChatMessage[], maxNewTokens: number): Promise<void> => {
    const stop = stops.get(id)!
    try {
      if (stop.interrupted) return deps.post({ type: 'assistant-done', id })
      const generate = await deps.load()
      if (stop.interrupted) return deps.post({ type: 'assistant-done', id })
      let raw = ''
      let sent = 0
      await generate(messages, {
        maxNewTokens,
        stopping: stop,
        onText: (text) => {
          raw += text.replace(SPECIAL_TOKENS, '')
          const visible = visibleAssistantText(raw)
          if (visible.length <= sent) return
          deps.post({ type: 'assistant-delta', id, text: visible.slice(sent) })
          sent = visible.length
        },
      })
      deps.post({ type: 'assistant-done', id })
    } catch (error) {
      const code = deps.classify(error)
      deps.post({ type: 'assistant-error', id, code, message: ASSISTANT_ERRORS[code] })
    } finally {
      stops.delete(id)
    }
  }

  return {
    chat(id: string, messages: AssistantChatMessage[], maxNewTokens: number): Promise<void> {
      stops.set(id, { interrupted: false })
      const next = queue.then(() => run(id, messages, maxNewTokens))
      queue = next.catch(() => undefined) // odrzucony run nie blokuje kolejnych
      return next
    },
    stop(id: string): void {
      const stop = stops.get(id)
      if (!stop) return
      stop.interrupted = true
      stop.onInterrupt?.()
    },
  }
}
