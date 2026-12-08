/**
 * Tekst dokumentu do RAG bez wysyłania pliku na serwer (ADR-0064 pkt 4).
 * PDF-y z warstwą tekstową czyta liteparse (ten sam WASM co tłumacz); skan bez tekstu
 * wymaga OCR i kończy się czytelnym komunikatem.
 */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024
export const DOCUMENT_ACCEPT = '.pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown'

export type DocumentKind = 'text' | 'pdf'
export type DocumentError = 'empty' | 'tooLarge' | 'unsupported' | 'noText'

const isText = (file: File): boolean =>
  /\.(txt|md|markdown)$/i.test(file.name) || file.type.startsWith('text/')

const isPdf = (file: File): boolean => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

const pdfText = async (file: File): Promise<string> => {
  const [{ default: initLiteParse, LiteParse }, { default: wasmUrl }] = await Promise.all([
    import('@llamaindex/liteparse-wasm'),
    import('@llamaindex/liteparse-wasm/liteparse_wasm_bg.wasm?url'),
  ])
  await initLiteParse({ module_or_path: wasmUrl })
  const parser = new LiteParse({ ocrEnabled: false, outputFormat: 'text' })
  try {
    const result = await parser.parse(new Uint8Array(await file.arrayBuffer()))
    return result.text
  } finally {
    parser.free()
  }
}

export async function extractDocument(file: File): Promise<{ kind: DocumentKind; text: string }> {
  if (file.size === 0) throw new Error('empty' satisfies DocumentError)
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error('tooLarge' satisfies DocumentError)
  if (isText(file)) {
    const text = await file.text()
    if (!text.trim()) throw new Error('empty' satisfies DocumentError)
    return { kind: 'text', text }
  }
  if (isPdf(file)) {
    const text = await pdfText(file)
    if (!text.trim()) throw new Error('noText' satisfies DocumentError)
    return { kind: 'pdf', text }
  }
  throw new Error('unsupported' satisfies DocumentError)
}
