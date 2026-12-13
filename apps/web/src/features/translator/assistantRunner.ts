import {
  cutAtToolCall,
  holdPartialToolTag,
  parseToolCallBlocks,
  visibleAssistantText,
  type AssistantChatMessage,
  type AssistantErrorCode,
  type AssistantToolSpec,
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
  options: {
    maxNewTokens: number
    tools?: AssistantToolSpec[]
    onText: (text: string) => void
    stopping: RunStop
  },
) => Promise<void>

export interface AssistantRunnerDeps {
  load(): Promise<AssistantGenerator>
  post(message: TranslatorWorkerResponse): void
  classify(error: unknown): AssistantErrorCode
}

const ASSISTANT_ERRORS: Record<AssistantErrorCode, string> = {
  NOT_DOWNLOADED: 'Model asystenta nie jest pobrany na tym urządzeniu. Pobierz go na ekranie asystenta.',
  RUNTIME_FAILED: 'Model asystenta nie działa na tym urządzeniu.',
  OOM_FALLBACK:
    'Brak pamięci lub wsparcia WebGPU dla większego modelu — przywrócono bezpieczny model domyślny.',
  RUNTIME_ERROR: 'Model lokalny przerwał odpowiedź. Spróbuj ponownie albo użyj OpenRoutera.',
}

const EMPTY_RESPONSE_ERROR =
  'Model nie wygenerował odpowiedzi. Spróbuj zadać pytanie inaczej albo wybierz inny model.'

// Znaczniki czatu Qwen3 (`<|im_end|>` itd.): dekodujemy bez `skip_special_tokens`, żeby `</think>` przetrwał.
const SPECIAL_TOKENS = /<\|[^|>]*\|>/g

/** Niedomknięte albo niepoprawne `<tool_call>`: odpowiedź kończy się błędem, a nie pustym dymkiem. */
class InvalidToolCallError extends Error {}

/** Model zakończył generację bez ani jednego widocznego tokenu i bez wywołania narzędzia. */
class EmptyAssistantResponseError extends Error {}

/**
 * Odpowiedzi asystenta w workerze (ADR-0064 pkt 2): jedna generacja naraz na wspólnym Qwen3,
 * Stop działa także przed startem (w trakcie ładowania), a każda odpowiedź kończy się
 * `assistant-done` albo `assistant-error` z jej id — strumień w UI nigdy nie wisi.
 * Wywołania narzędzi (ADR-0077) wychodzą osobno jako `assistant-tool-call`, po zakończeniu generacji.
 */
export function createAssistantRunner(deps: AssistantRunnerDeps) {
  const stops = new Map<string, { interrupted: boolean; onInterrupt?: () => void }>()
  let queue: Promise<void> = Promise.resolve()

  const run = async (
    id: string,
    messages: AssistantChatMessage[],
    maxNewTokens: number,
    tools: AssistantToolSpec[] | undefined,
  ): Promise<void> => {
    const stop = stops.get(id)!
    try {
      if (stop.interrupted) return deps.post({ type: 'assistant-done', id })
      deps.post({ type: 'assistant-status', id, phase: 'loading' })
      const generate = await deps.load()
      if (stop.interrupted) return deps.post({ type: 'assistant-done', id })
      deps.post({ type: 'assistant-status', id, phase: 'thinking' })
      let raw = ''
      let sent = 0
      let responded = false
      // Dymek pokazuje tekst przed wywołaniem narzędzia; znacznik i jego wstrzymany początek nie migają.
      const show = (visible: string): void => {
        if (visible.length <= sent) return
        if (!responded) {
          responded = true
          deps.post({ type: 'assistant-status', id, phase: 'responding' })
        }
        deps.post({ type: 'assistant-delta', id, text: visible.slice(sent) })
        sent = visible.length
      }
      await generate(messages, {
        maxNewTokens,
        tools,
        stopping: stop,
        onText: (text) => {
          raw += text.replace(SPECIAL_TOKENS, '')
          show(holdPartialToolTag(cutAtToolCall(visibleAssistantText(raw))))
        },
      })
      const parsed = parseToolCallBlocks(raw)
      if (!parsed.valid) throw new InvalidToolCallError('niepoprawne wywołanie narzędzia')
      // Wywołanie spoza listy nie ma wykonawcy w aplikacji i zostałoby w `pending` na zawsze.
      const offered = new Set((tools ?? []).map((tool) => tool.function.name))
      if (parsed.calls.some((call) => !offered.has(call.name))) {
        throw new InvalidToolCallError('wywołanie spoza listy narzędzi')
      }
      show(cutAtToolCall(visibleAssistantText(raw)))
      // Po Stop tekst zostaje, ale narzędzi nie uruchamiamy: użytkownik przerwał odpowiedź.
      if (stop.interrupted) return deps.post({ type: 'assistant-done', id })
      if (parsed.calls.length > 0) {
        deps.post({ type: 'assistant-status', id, phase: 'tool-call', toolName: parsed.calls[0]?.name })
        parsed.calls.forEach((call, index) =>
          deps.post({
            type: 'assistant-tool-call',
            id,
            toolCallId: `${id}-${index}`,
            name: call.name,
            args: call.arguments,
          }),
        )
      } else if (sent === 0) {
        throw new EmptyAssistantResponseError('pusta odpowiedź')
      }
      deps.post({ type: 'assistant-done', id })
    } catch (error) {
      if (error instanceof EmptyAssistantResponseError) {
        deps.post({ type: 'assistant-error', id, code: 'RUNTIME_ERROR', message: EMPTY_RESPONSE_ERROR })
        return
      }
      const code = error instanceof InvalidToolCallError ? 'RUNTIME_ERROR' : deps.classify(error)
      deps.post({ type: 'assistant-error', id, code, message: ASSISTANT_ERRORS[code] })
    } finally {
      stops.delete(id)
    }
  }

  return {
    chat(
      id: string,
      messages: AssistantChatMessage[],
      maxNewTokens: number,
      tools?: AssistantToolSpec[],
    ): Promise<void> {
      stops.set(id, { interrupted: false })
      const next = queue.then(() => run(id, messages, maxNewTokens, tools))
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
