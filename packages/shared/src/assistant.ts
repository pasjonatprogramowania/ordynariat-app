/**
 * Ustawienia asystenta AI (ADR-0064). Klucz OpenRoutera i zgoda leżą tylko w urządzeniu
 * (localStorage) — nigdy w PocketBase, logach ani kolejce offline.
 */
import { z } from 'zod'
import { DEFAULT_ASSISTANT_LOCAL_MODEL, type AssistantLocalModelKey } from './localModels.js'

/** Zmiana treści ostrzeżenia o wysyłce danych = nowa wersja = ponowna zgoda. */
export const ASSISTANT_CONSENT_VERSION = '2026-12-05-v1'
export const DEFAULT_OPENROUTER_MODEL = 'openrouter/auto'

export type AssistantMode = 'local' | 'openrouter' | 'cloudflare'

export interface AssistantSettings {
  mode: AssistantMode
  apiKey: string
  model: string
  consentVersion: string
  /** Model w telefonie (ADR-0082). */
  localModel: AssistantLocalModelKey
  cloudflareConsentVersion?: string
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  mode: 'local',
  apiKey: '',
  model: DEFAULT_OPENROUTER_MODEL,
  consentVersion: '',
  localModel: DEFAULT_ASSISTANT_LOCAL_MODEL,
}

const settingsSchema = z.object({
  mode: z.enum(['local', 'openrouter', 'cloudflare']),
  apiKey: z
    .string()
    .max(500)
    .transform((s) => s.trim()),
  model: z
    .string()
    .max(200)
    .transform((s) => s.trim() || DEFAULT_OPENROUTER_MODEL),
  consentVersion: z.string().max(40),
  localModel: z
    .enum(['small', 'standard', 'medium', 'mediumPlus', 'large', 'largePlus'])
    .catch(DEFAULT_ASSISTANT_LOCAL_MODEL),
  cloudflareConsentVersion: z.string().max(40).optional(),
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

/** Cloudflare Workers AI wolno wywołać tylko w trybie cloudflare, po zalogowaniu, online, ze zgodą i aktywną konfiguracją serwera. */
export function cloudflareAssistantReady(
  s: AssistantSettings,
  ctx: {
    isAuthenticated: boolean
    isOnline: boolean
    serverAvailable: boolean
    expectedConsentVersion: string
  },
): boolean {
  return (
    s.mode === 'cloudflare' &&
    ctx.isAuthenticated &&
    ctx.isOnline &&
    ctx.serverAvailable &&
    s.cloudflareConsentVersion === ctx.expectedConsentVersion
  )
}

/** Wywołanie narzędzia w formacie szablonu Qwen3 (`tool_calls` w wiadomości asystenta). */
export interface AssistantToolCall {
  type: 'function'
  function: { name: string; arguments: Record<string, unknown> }
}

/** Wiadomość dla lokalnego Qwen3 (szablon czatu transformers.js). Rola `tool` niesie wynik narzędzia. */
export interface AssistantChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: AssistantToolCall[]
}

/** Definicja narzędzia w formacie funkcji, którą szablon Qwen3 wkłada do promptu (ADR-0077). */
export interface AssistantToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

/** Kształt wiadomości dostawcy czatu (`vue-llm` `ChatMessage`), bez zależności od Vue. */
export interface ProviderChatMessage {
  role: string
  content: string | ReadonlyArray<{ type: string; text?: string }>
  toolCalls?: ReadonlyArray<{ name: string; args: unknown }>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Wiadomości dla modelu lokalnego: tekst części, wywołania narzędzi asystenta i ich wyniki.
 * Szablon Qwen3 renderuje je jako `<tool_call>` i `<tool_response>`. Części nietekstowe pomija.
 */
export function toAssistantChatMessages(messages: readonly ProviderChatMessage[]): AssistantChatMessage[] {
  const out: AssistantChatMessage[] = []
  for (const m of messages) {
    if (m.role !== 'system' && m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') continue
    const content =
      typeof m.content === 'string'
        ? m.content
        : m.content.map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('')
    if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content,
        tool_calls: m.toolCalls.map((call) => ({
          type: 'function',
          function: { name: call.name, arguments: isRecord(call.args) ? call.args : {} },
        })),
      })
    } else {
      out.push({ role: m.role, content })
    }
  }
  return out
}

/** Definicje narzędzi `vue-llm` w formacie funkcji dla szablonu czatu (`tools`). */
export function toAssistantToolSpecs(
  tools: ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>,
): AssistantToolSpec[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }))
}

const TOOL_OPEN = '<tool_call>'
const TOOL_CLOSE = '</tool_call>'

const toolCallSchema = z.object({
  name: z.string().min(1).max(64),
  arguments: z.record(z.string(), z.unknown()).default({}),
})

export interface ParsedToolCalls {
  calls: Array<{ name: string; arguments: Record<string, unknown> }>
  /** `false`, gdy blok się nie domyka albo JSON nie przechodzi walidacji. */
  valid: boolean
}

/**
 * Wywołania narzędzi z odpowiedzi Qwen3: `<tool_call>{"name": …, "arguments": {…}}</tool_call>`.
 * Model 0,6 mld nie ma constrained decoding, więc każdy blok przechodzi walidację zod (AGENTS §8.2).
 */
export function parseToolCallBlocks(raw: string): ParsedToolCalls {
  let rest = raw.replace(/<think>[\s\S]*?<\/think>/g, '')
  const calls: ParsedToolCalls['calls'] = []
  for (let start = rest.indexOf(TOOL_OPEN); start >= 0; start = rest.indexOf(TOOL_OPEN)) {
    const end = rest.indexOf(TOOL_CLOSE, start)
    if (end < 0) return { calls, valid: false }
    let data: unknown
    try {
      data = JSON.parse(rest.slice(start + TOOL_OPEN.length, end))
    } catch {
      return { calls, valid: false }
    }
    const parsed = toolCallSchema.safeParse(data)
    if (!parsed.success) return { calls, valid: false }
    calls.push(parsed.data)
    rest = rest.slice(end + TOOL_CLOSE.length)
  }
  return { calls, valid: true }
}

const nearbyArgsSchema = z.object({
  category: z.string().optional().catch(undefined),
  limit: z.number().optional().catch(undefined),
})

/** Argumenty `find_nearby_points` od modelu: pole o złym typie znika, a nie psuje całe wywołanie. */
export function parseNearbyArgs(args: unknown): { category?: string; limit?: number } {
  const parsed = nearbyArgsSchema.safeParse(args ?? {})
  return parsed.success ? parsed.data : {}
}

const openPageArgsSchema = z.object({ page: z.string() })

/** Nazwa strony od modelu; cokolwiek innego niż tekst w polu `page` to `null`. */
export function parseOpenPageArgs(args: unknown): string | null {
  const parsed = openPageArgsSchema.safeParse(args)
  return parsed.success ? parsed.data.page : null
}

/** Tekst przed pierwszym wywołaniem narzędzia; od `<tool_call>` to instrukcja dla aplikacji, nie treść dymka. */
export function cutAtToolCall(text: string): string {
  const at = text.indexOf(TOOL_OPEN)
  return at < 0 ? text : text.slice(0, at)
}

/**
 * Wstrzymuje końcówkę, która może być początkiem `<tool_call>` i dopiero przyjdzie w kolejnym
 * fragmencie (np. `<too`). Dzięki temu znacznik nie miga w dymku jako zwykły tekst.
 */
export function holdPartialToolTag(text: string): string {
  for (let len = Math.min(TOOL_OPEN.length - 1, text.length); len > 0; len -= 1) {
    if (text.endsWith(TOOL_OPEN.slice(0, len))) return text.slice(0, text.length - len)
  }
  return text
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
