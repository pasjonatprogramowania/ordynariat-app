import { computed, ref } from 'vue'
import { useAutoScroll, useChat, type LLMProvider } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import { splitForRetry } from './assistantRetry'
import { retrieveContext } from './rag'
import { createAssistantStorage } from './storage'
import { searchDocumentsTool, webSearchTool } from './tools'

export interface AssistantChatOptions {
  provider: LLMProvider
  /** Getter, nie wartość: zmiana modelu w ustawieniach trafia do kolejnych odpowiedzi. */
  model: () => string
  /** Model w telefonie: osobna historia, żeby nie trafiała potem do OpenRoutera (ADR-0064). */
  local: boolean
}

/** Stan rozmowy asystenta: `useChat` z historią w IndexedDB, przewijanie i akcje (ADR-0064, ADR-0065). */
export function useAssistantChat(options: AssistantChatOptions) {
  const { t } = useI18n()
  const storage = createAssistantStorage()
  const chatId = options.local ? 'local' : 'default'
  // Fragmenty dokumentów trafiają do promptu systemowego tuż przed wysłaniem pytania;
  // model dostaje tylko pasujące fragmenty, nie całe pliki (ADR-0064 pkt 4).
  const ragContext = ref('')
  const system = (): string =>
    t('assistant.systemPrompt') + (ragContext.value ? `\n\n${ragContext.value}` : '')
  const chat = useChat({
    id: chatId,
    provider: options.provider,
    model: options.model,
    system,
    storage,
    // Model lokalny ignoruje narzędzia (Qwen3-0.6B słabo trzyma schemat — ADR-0064).
    tools: [webSearchTool, searchDocumentsTool],
  })

  const busy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming')
  // Przed wczytaniem historii wysyłka nadpisałaby ją (vue-llm odrzuca spóźniony odczyt).
  const canSend = computed(() => chat.isRestored.value && !busy.value && chat.input.value.trim().length > 0)
  const visible = computed(() => chat.messages.value.filter((m) => m.role !== 'system'))
  const showRegenerate = computed(() => !busy.value && visible.value.at(-1)?.role === 'assistant')
  // Przewijanie zostaje na dole, dopóki użytkownik sam nie przewinie w górę (vue-llm).
  const { container, isAtBottom, scrollToBottom } = useAutoScroll({ threshold: 48 })

  const send = async (): Promise<void> => {
    if (!canSend.value) return
    ragContext.value = await retrieveContext(chat.input.value)
    void chat.sendMessage()
    scrollToBottom('smooth')
  }
  const regenerate = async (): Promise<void> => {
    const question = [...chat.messages.value].reverse().find((m) => m.role === 'user')
    const text = question?.parts.map((part) => (part.type === 'text' ? part.text : '')).join('') ?? ''
    ragContext.value = text ? await retrieveContext(text) : ''
    void chat.regenerate()
  }
  // Po błędzie nie ma odpowiedzi do wygenerowania ponownie: ponawiamy ostatnie pytanie.
  const retry = async (): Promise<void> => {
    const plan = splitForRetry(chat.messages.value)
    if (!plan) return
    ragContext.value = await retrieveContext(plan.text)
    chat.setMessages(plan.history)
    // Obiekt, nie string: vue-llm czyści `input` tylko przy wysyłce tekstu z pola — szkic zostaje.
    void chat.sendMessage({ text: plan.text })
  }
  const newConversation = (): void => {
    chat.stop()
    chat.setMessages([])
  }
  // Wyłączenie usuwa też historię z urządzenia (rejestr RODO, cel 14).
  const clear = async (): Promise<void> => {
    newConversation()
    await storage.remove(chatId)
  }

  return {
    chat,
    busy,
    canSend,
    visible,
    showRegenerate,
    container,
    isAtBottom,
    scrollToBottom,
    send,
    regenerate,
    retry,
    newConversation,
    clear,
  }
}
