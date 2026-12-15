/**
 * Narzędzia asystenta (ADR-0064 pkt 3). Wyszukiwanie idzie przez proxy PocketBase
 * (`/api/ordynariat/assistant/search`): klucz sesji zostaje w nagłówku, a host DuckDuckGo
 * wybiera serwer, nie przeglądarka użytkownika.
 */
import { defineTool } from 'vue-llm'
import { request } from '@ordynariat/api-client'
import { sessionClient } from '@/stores/session'
import { searchDocuments } from './rag'
import { deviceTools } from './localTools'

export const WEB_SEARCH_TOOL = 'web_search'
export const SEARCH_DOCUMENTS_TOOL = 'search_documents'

export interface WebSearchResult {
  title: string
  url: string
  snippet: string
}

export type WebSearchOutput = { results: WebSearchResult[] } | { error: string }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const isResult = (value: unknown): value is WebSearchResult => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return typeof item.title === 'string' && typeof item.url === 'string' && typeof item.snippet === 'string'
}

/** Odpowiedź proxy walidowana przed pokazaniem modelowi i użytkownikowi. */
export function parseSearchResponse(payload: unknown): WebSearchOutput {
  const results = (payload as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) return { error: 'Wyszukiwanie nie zwróciło wyników.' }
  return { results: results.filter(isResult).slice(0, 5) }
}

export async function searchWeb(query: string): Promise<WebSearchOutput> {
  try {
    const payload = await request<unknown>(sessionClient.url, '/api/ordynariat/assistant/search', {
      query: { q: query },
      token: sessionClient.authToken,
      timeout: 8000,
      retries: 0,
    })
    return parseSearchResponse(payload)
  } catch {
    return { error: 'Wyszukiwanie w internecie nie powiodło się. Spróbuj ponownie później.' }
  }
}

export const webSearchTool = defineTool<{ query: string }, WebSearchOutput>({
  name: WEB_SEARCH_TOOL,
  description:
    'Wyszukaj w internecie aktualne informacje (pogoda, godziny, utrudnienia, wiadomości). ' +
    'Użyj krótkiego zapytania. W odpowiedzi podaj źródła z wyników.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Krótkie zapytanie, maks. 200 znaków.' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  execute: async (args: unknown) => {
    const query = text((args as { query?: unknown } | null)?.query)
      .trim()
      .slice(0, 200)
    if (!query) return { error: 'Brak zapytania.' }
    return searchWeb(query)
  },
})

export interface DocumentSearchHit {
  documentName: string
  text: string
}

export type DocumentSearchOutput = { results: DocumentSearchHit[] } | { error: string }

export const searchDocumentsTool = defineTool<{ query: string }, DocumentSearchOutput>({
  name: SEARCH_DOCUMENTS_TOOL,
  description:
    'Przeszukaj dokumenty dodane przez użytkownika (PDF, notatki) i zwróć pasujące fragmenty. ' +
    'Przy odpowiedzi podaj nazwę dokumentu, z którego pochodzi fragment.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Słowa do znalezienia w dokumentach.' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  execute: async (args: unknown) => {
    const query = text((args as { query?: unknown } | null)?.query)
      .trim()
      .slice(0, 200)
    if (!query) return { error: 'Brak zapytania.' }
    try {
      const hits = await searchDocuments(query)
      return {
        results: hits.map(({ documentName, text: fragment }) => ({ documentName, text: fragment })),
      }
    } catch {
      return { error: 'Nie udało się przeszukać dokumentów.' }
    }
  },
})

/**
 * Wywołanie narzędzia, którego nie zaoferowano w rozmowie (#447). vue-llm wywołuje `onToolCall` tylko dla narzędzi
 * bez `execute`, czyli dla nieznanych nazw. Wyjątek zamyka wywołanie w stanie `error` i wraca do modelu jako wynik-błąd,
 * zamiast zostawić kartę w `pending` na zawsze.
 */
export function rejectUnofferedToolCall(call: { toolName: string }): never {
  throw new Error(`Narzędzie „${call.toolName}” nie jest dostępne w tej rozmowie.`)
}

/**
 * Narzędzia w rozmowie zależne od trybu. Model lokalny nie dostaje `web_search`: zapytanie opuściłoby telefon (ADR-0064).
 * Narzędzia na urządzeniu są tylko lokalnie, bo odległości zdradziłyby dostawcy w chmurze, gdzie jest użytkownik (ADR-0077).
 */
export function assistantTools(local: boolean) {
  return local ? [searchDocumentsTool, ...deviceTools] : [webSearchTool, searchDocumentsTool]
}
