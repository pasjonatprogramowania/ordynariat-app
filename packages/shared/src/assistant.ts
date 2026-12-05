/**
 * Ustawienia asystenta AI (ADR-0064). Klucz OpenRoutera i zgoda leżą tylko w urządzeniu
 * (localStorage) — nigdy w PocketBase, logach ani kolejce offline.
 */
import { z } from 'zod'

/** Zmiana treści ostrzeżenia o wysyłce danych = nowa wersja = ponowna zgoda. */
export const ASSISTANT_CONSENT_VERSION = '2026-12-05-v1'
export const DEFAULT_OPENROUTER_MODEL = 'openrouter/auto'

export type AssistantMode = 'local' | 'openrouter'

export interface AssistantSettings {
  mode: AssistantMode
  apiKey: string
  model: string
  consentVersion: string
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  mode: 'local',
  apiKey: '',
  model: DEFAULT_OPENROUTER_MODEL,
  consentVersion: '',
}

const settingsSchema = z.object({
  mode: z.enum(['local', 'openrouter']),
  apiKey: z
    .string()
    .max(500)
    .transform((s) => s.trim()),
  model: z
    .string()
    .max(200)
    .transform((s) => s.trim() || DEFAULT_OPENROUTER_MODEL),
  consentVersion: z.string().max(40),
})

/** Odczyt zapisu z urządzenia; cokolwiek niepoprawnego daje ustawienia domyślne. */
export function parseAssistantSettings(raw: string | null): AssistantSettings {
  if (!raw) return { ...DEFAULT_ASSISTANT_SETTINGS }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ...DEFAULT_ASSISTANT_SETTINGS }
  }
  const parsed = settingsSchema.safeParse(data)
  return parsed.success ? parsed.data : { ...DEFAULT_ASSISTANT_SETTINGS }
}

/** OpenRouter wolno wywołać tylko w trybie OpenRouter, z kluczem i aktualną zgodą. */
export function openRouterReady(s: AssistantSettings): boolean {
  return s.mode === 'openrouter' && s.apiKey.trim() !== '' && s.consentVersion === ASSISTANT_CONSENT_VERSION
}

/** Wiadomość dla lokalnego Qwen3 (szablon czatu transformers.js). */
export interface AssistantChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Kształt wiadomości dostawcy czatu (`vue-llm` `ChatMessage`), bez zależności od Vue. */
export interface ProviderChatMessage {
  role: string
  content: string | ReadonlyArray<{ type: string; text?: string }>
}

/** Tekst z wiadomości dostawcy; wiadomości narzędzi i części nietekstowe pomija (model lokalny bez narzędzi). */
export function toAssistantChatMessages(messages: readonly ProviderChatMessage[]): AssistantChatMessage[] {
  const out: AssistantChatMessage[] = []
  for (const m of messages) {
    if (m.role !== 'system' && m.role !== 'user' && m.role !== 'assistant') continue
    const content =
      typeof m.content === 'string'
        ? m.content
        : m.content.map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('')
    out.push({ role: m.role, content })
  }
  return out
}

const THINK_OPEN = '<think>'

/**
 * Część odpowiedzi do pokazania: Qwen3 nawet z `enable_thinking: false` zaczyna od bloku
 * `<think>…</think>`, którego nie pokazujemy. Niezamknięty blok (lub jego początek) to jeszcze nic.
 */
export function visibleAssistantText(raw: string): string {
  if (THINK_OPEN.startsWith(raw)) return ''
  if (!raw.startsWith(THINK_OPEN)) return raw
  const end = raw.indexOf('</think>')
  return end < 0 ? '' : raw.slice(end + '</think>'.length).replace(/^\s+/, '')
}
