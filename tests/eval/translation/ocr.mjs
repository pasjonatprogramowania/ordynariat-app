/**
 * OCR w Node tym samym silnikiem co worker przeglądarki (ADR-0059): `@llamaindex/liteparse-wasm`
 * + `OCRia-nano-1` (latin). Zwraca tekst i pewność rozpoznania z `textItems[].confidence`.
 * Użycie CLI: node ocr.mjs <plik.pdf> [katalog-wyjścia] → zapisuje <nazwa>.txt i <nazwa>.json.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import initLiteParse, { LiteParse, OcriaNano } from '@llamaindex/liteparse-wasm'

const require = createRequire(import.meta.url)
let ocria = null

async function ensureEngine() {
  if (ocria) return ocria
  const wasmPath = require.resolve('@llamaindex/liteparse-wasm/liteparse_wasm_bg.wasm')
  await initLiteParse({ module_or_path: readFileSync(wasmPath) })
  ocria = await OcriaNano.fromUrl({ scripts: ['latin'], layout: false, verify: true })
  return ocria
}

/** OCR całego dokumentu; `confidences` to pewności elementów rozpoznanych przez OCR. */
export async function recognizeDocument(bytes) {
  const engine = await ensureEngine()
  const parser = LiteParse.withOcriaNano({ ocrEnabled: true, outputFormat: 'text' }, engine)
  try {
    const result = await parser.parse(bytes)
    const confidences = []
    for (const page of result.pages ?? []) {
      for (const item of page.textItems ?? []) {
        if (typeof item.confidence === 'number') confidences.push(item.confidence)
      }
    }
    return { text: result.text ?? '', pageCount: result.pages?.length || 1, confidences }
  } finally {
    parser.free()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, outDir = 'data/ocr-out'] = process.argv.slice(2)
  const started = Date.now()
  const { text, pageCount, confidences } = await recognizeDocument(new Uint8Array(readFileSync(file)))
  mkdirSync(outDir, { recursive: true })
  const name = basename(file, '.pdf')
  writeFileSync(join(outDir, `${name}.txt`), text)
  const mean = confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : null
  const summary = {
    file: name,
    pageCount,
    items: confidences.length,
    meanConfidence: mean,
    ms: Date.now() - started,
  }
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify({ ...summary, confidences }))
  console.log(JSON.stringify(summary))
}
