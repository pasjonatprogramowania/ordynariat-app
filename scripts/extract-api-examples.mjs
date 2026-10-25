// Wyciąga wykonywalne przykłady curl z docs/architecture/api.md (N-05).
// Konwencja: blok ```bash z komentarzem `# api-example: <nazwa>` — w maks. 5
// liniach powyżej płotka albo w pierwszych liniach wewnątrz bloku — jest
// wykonywany przez test integracyjny.
// Oczekiwany status: linia `# expected: <3 cyfry>` wewnątrz bloku (domyślnie 200).
// Blok bash BEZ znacznika jest pomijany (ilustracja, nie kontrakt).
// Uruchomienie: node scripts/extract-api-examples.mjs [--file <md>] [--out <json>]
// Eksport extractExamples(markdown), toCurlRequest(name, commandText) do testów jednostkowych.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_FILE = join(ROOT, 'docs', 'architecture', 'api.md')
export const DEFAULT_OUT = join(ROOT, 'tests', 'integration', 'docs', 'generated-examples.json')

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'])

/** Dzieli wiersz polecenia jak powłoka (pojedyncze/cudzysłowy, backslash). */
function tokenize(command) {
  const tokens = []
  let cur = ''
  let quote = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && i + 1 < command.length) cur += command[++i]
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '\\' && i + 1 < command.length) {
      const next = command[i + 1]
      if (next === '\n') {
        i++ // kontynuacja wiersza zniknęła już wcześniej, awaryjnie
      } else {
        cur += next
        i++
      }
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur)
        cur = ''
      }
    } else {
      cur += ch
    }
  }
  if (cur) tokens.push(cur)
  return tokens
}

/**
 * Zamienia jedno polecenie curl na ApiExample.
 * Rzuca Error przy nieznanej metodzie albo braku ścieżki /api/.
 */
export function toCurlRequest(name, commandText) {
  const singleLine = commandText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .join(' ')
    .replace(/\\\s+/g, ' ')
  const tokens = tokenize(singleLine)
  if (tokens[0] !== 'curl') throw new Error(`przykład "${name}": blok musi zaczynać się od curl`)
  let method = null
  let url = null
  const headers = {}
  let body = null
  let hasBody = false
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '-X' || t === '--request') {
      method = (tokens[++i] || '').toUpperCase()
    } else if (t === '-H' || t === '--header') {
      const raw = tokens[++i] || ''
      const idx = raw.indexOf(':')
      if (idx > 0) headers[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim()
    } else if (t === '--oauth2-bearer' || t.startsWith('--oauth2-bearer=')) {
      const raw = t.includes('=') ? t.slice(t.indexOf('=') + 1) : tokens[++i] || ''
      headers.Authorization = raw.startsWith('Bearer ') ? raw : `Bearer ${raw}`
    } else if (t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') {
      hasBody = true
      const raw = tokens[++i] || ''
      body = body === null ? raw : `${body}&${raw}`
    } else if (t.startsWith('-')) {
      // Flagi bez argumentu (-sS, -f, --fail): ignorujemy.
      continue
    } else if (url === null && (/^https?:\/\//.test(t) || t.startsWith('/') || t.startsWith('$'))) {
      url = t
    }
  }
  if (!method) method = hasBody ? 'POST' : 'GET'
  if (!ALLOWED_METHODS.has(method)) throw new Error(`przykład "${name}": nieznana metoda ${method}`)
  if (!url) throw new Error(`przykład "${name}": brak adresu URL`)
  // Ścieżka: odcinamy schemat+host albo zmienną ($BASE, ${BASE}).
  let path = url
  const httpMatch = path.match(/^https?:\/\/[^/]+(\/.*)$/)
  if (httpMatch) path = httpMatch[1]
  else {
    const varMatch = path.match(/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?(.*)$/)
    if (varMatch) path = varMatch[1] || '/'
  }
  if (!path.startsWith('/api/'))
    throw new Error(`przykład "${name}": ścieżka nie zaczyna się od /api/: ${path}`)
  let parsedBody = null
  if (body !== null) {
    try {
      parsedBody = JSON.parse(body)
    } catch {
      parsedBody = body
    }
  }
  return { name, method, path, headers, body: parsedBody, expectedStatus: 200 }
}

/** Wyciąga przykłady z treści markdown (tylko bloki bash ze znacznikiem). */
export function extractExamples(markdown) {
  const lines = markdown.split('\n')
  const examples = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('```bash')) continue
    // Znacznik w maks. 5 liniach powyżej płotka.
    let name = null
    for (let j = Math.max(0, i - 5); j < i; j++) {
      const m = lines[j].match(/^#\s*api-example:\s*(\S.+?)\s*$/)
      if (m) name = m[1]
    }
    const block = []
    let k = i + 1
    while (k < lines.length && !lines[k].startsWith('```')) {
      block.push(lines[k])
      k++
    }
    i = k
    if (!name) {
      // Awaryjnie: znacznik jako pierwsze linie komentarza wewnątrz bloku.
      for (const bl of block.slice(0, 3)) {
        const m = bl.trim().match(/^#\s*api-example:\s*(\S.+?)\s*$/)
        if (m) {
          name = m[1]
          break
        }
      }
    }
    if (!name) continue // blok bez znacznika: ilustracja, nie kontrakt
    const expectedMatch = block.join('\n').match(/^#\s*(?:expected|status):\s*(\d{3})\s*$/m)
    const example = toCurlRequest(name, block.join('\n'))
    example.expectedStatus = expectedMatch ? Number(expectedMatch[1]) : 200
    examples.push(example)
  }
  examples.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return examples
}

function argValue(argv, flag) {
  const idx = argv.indexOf(flag)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url)
if (isCli) {
  try {
    const file = argValue(process.argv, '--file') || DEFAULT_FILE
    const out = argValue(process.argv, '--out') || DEFAULT_OUT
    const examples = extractExamples(readFileSync(file, 'utf8'))
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, `${JSON.stringify(examples, null, 2)}\n`)
    console.log(`zapisano ${examples.length} przykładów → ${out}`)
  } catch (err) {
    console.error(`extract-api-examples: ${err.message}`)
    process.exitCode = 1
  }
}
