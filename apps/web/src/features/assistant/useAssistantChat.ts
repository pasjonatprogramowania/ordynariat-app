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

/** Stan rozmowy asystenta: `useChat` z historią w IndexedDB, przewijanie i akcje (ADR-0064, ADR-0066). */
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
    tools: [webSearchTool, searchDocumentsTool],
  })

  const busy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming')
  // Przed wczytaniem historii wysyłka nadpisałaby ją (vue-llm odrzuca spóźniony odczyt).
  // Podczas wyłączania OpenRoutera nie wysyłamy: odpowiedź trafiłaby do usuwanej historii.
  const disabling = ref(false)
  const canSend = computed(
    () => chat.isRestored.value && !busy.value && !disabling.value && chat.input.value.trim().length > 0,
  )
  const visible = computed(() => chat.messages.value.filter((m) => m.role !== 'system'))
  const showRegenerate = computed(
    () => !busy.value && !chat.error.value && visible.value.at(-1)?.role === 'assistant',
  )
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
    chat.clearError()
    chat.setMessages([])
  }
  // Wyłączenie usuwa też historię z urządzenia (rejestr RODO, cel 14).
  const clear = async (): Promise<void> => {
    if (disabling.value) return
    disabling.value = true
    newConversation()
    await storage.remove(chatId)
  }

  return {
    chat,
    busy,
    canSend,
    disabling,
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
