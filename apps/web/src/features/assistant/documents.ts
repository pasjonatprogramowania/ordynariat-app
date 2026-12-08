/**
 * Dokumenty RAG w IndexedDB (ADR-0064 pkt 4). Zapisujemy cały tekst i fragmenty,
 * więc indeks Orama odtwarza się po przeładowaniu bez ponownego czytania plików.
 */
import type { DocumentKind } from './extract'
import { DOCUMENTS_STORE, withAssistantStore } from './storage'

export interface AssistantDocument {
  id: string
  name: string
  kind: DocumentKind
  addedAt: string
  chunks: string[]
}

export const newDocumentId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const isDocument = (value: unknown): value is AssistantDocument => {
  if (typeof value !== 'object' || value === null) return false
  const doc = value as Record<string, unknown>
  return (
    typeof doc.id === 'string' &&
    typeof doc.name === 'string' &&
    (doc.kind === 'text' || doc.kind === 'pdf') &&
    typeof doc.addedAt === 'string' &&
    Array.isArray(doc.chunks) &&
    doc.chunks.every((chunk) => typeof chunk === 'string')
  )
}

export async function listDocuments(): Promise<AssistantDocument[]> {
  const stored = await withAssistantStore<unknown[]>(DOCUMENTS_STORE, 'readonly', (store) => store.getAll())
  return stored.filter(isDocument).sort((a, b) => a.addedAt.localeCompare(b.addedAt))
}

export async function saveDocument(doc: AssistantDocument): Promise<void> {
  await withAssistantStore(DOCUMENTS_STORE, 'readwrite', (store) => store.put(doc, doc.id))
}

export async function removeDocument(id: string): Promise<void> {
  await withAssistantStore(DOCUMENTS_STORE, 'readwrite', (store) => store.delete(id))
}

export async function clearDocuments(): Promise<void> {
  await withAssistantStore(DOCUMENTS_STORE, 'readwrite', (store) => store.clear())
}
