import { computed, ref } from 'vue'
import { useAutoScroll, useChat, type LLMProvider } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import { splitForRetry } from './assistantRetry'
import { retrieveContext } from './rag'
import { createAssistantArchive, createAssistantStorage, type ArchivedConversation } from './storage'
import { assistantTools, rejectUnofferedToolCall } from './tools'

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
  const archive = createAssistantArchive()
  const chatId = options.local ? 'local' : 'default'
  // Zakończone rozmowy tego trybu (ADR-0081); osobno dla telefonu i OpenRoutera.
  const history = ref<ArchivedConversation[]>([])
  const refreshHistory = async (): Promise<void> => {
    history.value = await archive.list(chatId)
  }
  void refreshHistory()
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
    tools: assistantTools(options.local),
    onToolCall: rejectUnofferedToolCall,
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
  const reset = (): void => {
    chat.stop()
    chat.clearError()
    chat.setMessages([])
  }
  // „Nowa rozmowa” nic nie kasuje: bieżąca (niepusta) trafia do archiwum (ADR-0081 pkt 2).
  const newConversation = async (): Promise<void> => {
    const current = [...chat.messages.value]
    reset()
    await archive.add(chatId, current)
    await refreshHistory()
  }
  // Otwarcie z historii: bieżąca idzie do archiwum, wybrana wraca jako bieżąca (pkt 3).
  const openConversation = async (id: string): Promise<void> => {
    if (!chat.isRestored.value || disabling.value) return
    const messages = await archive.take(chatId, id)
    if (disabling.value) return
    if (messages) {
      const current = [...chat.messages.value]
      reset()
      await archive.add(chatId, current)
      if (disabling.value) return
      chat.setMessages(messages)
    }
    await refreshHistory()
  }
  const removeConversation = async (id: string): Promise<void> => {
    await archive.remove(chatId, id)
    await refreshHistory()
  }
  // Wyłączenie usuwa z urządzenia rozmowę i jej archiwum (rejestr RODO, cel 14).
  const clear = async (): Promise<void> => {
    if (disabling.value) return
    disabling.value = true
    reset()
    history.value = []
    await Promise.all([storage.remove(chatId), archive.clear(chatId)])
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
    history,
    openConversation,
    removeConversation,
    clear,
  }
}
