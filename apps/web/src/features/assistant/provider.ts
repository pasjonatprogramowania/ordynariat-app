import type { LLMProvider } from 'vue-llm'
import { createOpenAI } from 'vue-llm/providers'

/** Pełny adres endpointu: `vue-llm` traktuje `baseURL` jako URL żądania, nie bazę. */
export const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions'

/**
 * Dostawca OpenRouter z kluczem użytkownika (ADR-0064 pkt 2). Żądanie idzie z przeglądarki wprost
 * do OpenRoutera; klucz nie trafia do PocketBase ani kolejki offline.
 */
export function createOpenRouterProvider(apiKey: string): LLMProvider {
  return createOpenAI({ apiKey, baseURL: OPENROUTER_CHAT_URL, dangerouslyAllowBrowser: true })
}
