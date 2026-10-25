// Walidacja diagramów Mermaid w dokumentacji architektury (N-03).
// Tylko tekstowo, bez renderowania (AGENTS.md § 7: zero nowych zależności).
// Uruchomienie: node scripts/check-diagrams.mjs [--file <plik>] [--model <plik>]
// Kod wyjścia: 1 przy błędzie, 0 przy samych ostrzeżeniach.
// Eksport checkDiagrams({file, modelFile}) do testów jednostkowych.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FILE = join(ROOT, 'docs', 'architecture', 'README.md')
const DEFAULT_MODEL = join(ROOT, 'docs', 'architecture', 'model-danych.md')

// Dozwolone nazwy usług i aktorów: te same co w docker-compose.yml (D-01)
// plus aktorzy z diagramu kontekstu i kolekcje systemowe PocketBase.
// Wszystko inne bez spacji (pojedynczy identyfikator węzła) to błąd —
// dzięki temu polska nazwa `uczestnicy` failuje (model używa `participants`).
export const ALLOWED_NON_COLLECTIONS = new Set(
  [
    // Usługi i wolumeny (nazwy jak w docker-compose.yml; caddy nie ma w compose,
    // ale jest jedynym wejściem — stąd na diagramach).
    'web',
    'admin',
    'api',
    'caddy',
    'pb_data',
    'backup',
    'tests',
    'harness',
    // Aktorzy i systemy zewnętrzne z diagramu kontekstu.
    'pielgrzym',
    'organizator',
    'ordynariat',
    'admin_tech',
    'admin_danych',
    'poczta',
    'kafle',
    'magazyn',
    'system',
    'uzytkownik',
    'uzytkownicy',
    // Elementy techniczne diagramów (węzły pomocnicze, nie kolekcje).
    'internet',
    'przegladarka',
    'indexeddb',
    'kolejka',
    'szkic',
    'formularz',
    'hook',
    'hook_rejestracji',
    'hook_walidacji',
    'hook_limitow',
    'hook_retencji',
    'settings',
    'limiter',
    'cron',
    'smtp',
    'token',
    'kod',
    'potwierdzenie',
    'konflikt',
    'cache',
    'sw',
    'pwa',
    'tls',
    'https',
    'otp',
    'otps',
    'ics',
    'push',
    'nasz_kod',
    'wbudowane',
    // Kolekcje systemowe PocketBase (nie w model-danych.md §3, bo nie nasze).
    '_otps',
    '_superusers',
  ].map((s) => s.toLowerCase()),
)

// Słowa kluczowe składni Mermaid — nie są identyfikatorami do kontroli.
const MERMAID_KEYWORDS = new Set(
  [
    'graph',
    'flowchart',
    'sequencediagram',
    'erdiagram',
    'c4context',
    'title',
    'lr',
    'rl',
    'tb',
    'bt',
    'td',
    'subgraph',
    'end',
    'direction',
    'participant',
    'actor',
    'create',
    'destroy',
    'note',
    'over',
    'right',
    'left',
    'of',
    'alt',
    'else',
    'opt',
    'loop',
    'par',
    'and',
    'rect',
    'critical',
    'option',
    'autonumber',
    'activate',
    'deactivate',
    'as',
  ].map((s) => s.toLowerCase()),
)

const SUPPORTED_FIRST = ['graph', 'flowchart', 'sequencediagram', 'erdiagram', 'c4context']
const VERIFY_RE = /<!--\s*zweryfikowano:\s*(\d{4}-\d{2}-\d{2})\s*·[^>]*-->/
const STALE_DAYS = 180

function parseArgs(argv) {
  let file = DEFAULT_FILE
  let modelFile = DEFAULT_MODEL
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file') file = resolve(argv[++i])
    else if (argv[i] === '--model') modelFile = resolve(argv[++i])
  }
  return { file, modelFile }
}

// Nazwy kolekcji z nagłówków `### 3.x `nazwa`` w model-danych.md §3.
export function collectCollections(modelText) {
  const out = new Set()
  for (const m of modelText.matchAll(/^###\s+3\.\d+(?:\.\d+)?\s+`([^`]+)`/gm)) {
    out.add(m[1])
  }
  return out
}

function extractBlocks(markdown) {
  const blocks = []
  const re = /```mermaid[ \t]*\r?\n([\s\S]*?)```/g
  let m
  while ((m = re.exec(markdown)) !== null) {
    blocks.push({ body: m[1], start: m.index, end: m.index + m[0].length })
  }
  return blocks
}

// Komentarz `zweryfikowano:` bezpośrednio przed blokiem (między komentarzem
// a blokiem tylko białe znaki i zdanie „Źródło prawdy: ...").
function findVerifyComment(markdown, blockStart) {
  const openIdx = markdown.lastIndexOf('<!--', blockStart)
  if (openIdx === -1) return null
  const closeIdx = markdown.indexOf('-->', openIdx)
  if (closeIdx === -1 || closeIdx > blockStart) return null
  const between = markdown.slice(closeIdx + 3, blockStart)
  if (/```/.test(between)) return null
  const comment = markdown.slice(openIdx, closeIdx + 3)
  return VERIFY_RE.test(comment) ? comment : null
}

function verifyDate(comment) {
  const m = comment.match(/zweryfikowano:\s*(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

// Identyfikatory węzłów: etykiety w cudzysłowach, teksty po `:` (sekwencje),
// etykiety krawędzi `|...|` i nazwy po `as` są usuwane — zostają gołe ID.
function extractIdentifiers(body, isSequence) {
  let t = body
  t = t.replace(/%%.*/g, ' ')
  t = t.replace(/"[^"]*"/g, ' ')
  t = t.replace(/'[^']*'/g, ' ')
  t = t.replace(/<br\s*\/?>/gi, ' ')
  if (isSequence) t = t.replace(/:[^\n]*/g, ' ')
  else t = t.replace(/\|[^|]*\|/g, ' ')
  t = t.replace(/\bas\b[^\n]*/gi, ' ')
  const words = t.match(/[A-Za-zĄąĆćĘęŁłŃńÓóŚśŹźŻż_][A-Za-zĄąĆćĘęŁłŃńÓóŚśŹźŻż0-9_]*/g) ?? []
  return words
}

export function checkDiagrams({ file = DEFAULT_FILE, modelFile = DEFAULT_MODEL } = {}) {
  const errors = []
  const warnings = []
  const markdown = readFileSync(file, 'utf8')
  const modelText = readFileSync(modelFile, 'utf8')
  const collections = collectCollections(modelText)
  const blocks = extractBlocks(markdown)

  blocks.forEach((block, i) => {
    const label = `diagram ${i + 1}`
    const firstLine = block.body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('%%'))
    if (!firstLine || !SUPPORTED_FIRST.some((k) => firstLine.toLowerCase().startsWith(k))) {
      errors.push(`${label}: blok mermaid musi zaczynać się od ${SUPPORTED_FIRST.join('/')}`)
      return
    }
    const comment = findVerifyComment(markdown, block.start)
    if (!comment) {
      errors.push(`${label}: brak komentarza zweryfikowano: przed blokiem mermaid`)
      return
    }
    const date = verifyDate(comment)
    if (date) {
      const ageDays = (Date.now() - new Date(`${date}T00:00:00Z`).getTime()) / 86400000
      if (ageDays > STALE_DAYS) {
        warnings.push(`${label}: weryfikacja z ${date} starsza niż ${STALE_DAYS} dni`)
      }
    }
    const isSequence = firstLine.toLowerCase().startsWith('sequencediagram')
    for (const id of extractIdentifiers(block.body, isSequence)) {
      const lower = id.toLowerCase()
      if (lower.length === 1) continue
      if (MERMAID_KEYWORDS.has(lower)) continue
      if (collections.has(id)) continue
      if (ALLOWED_NON_COLLECTIONS.has(lower)) continue
      errors.push(
        `${label}: nieznany identyfikator ${id} — brak w model-danych.md §3 i poza ALLOWED_NON_COLLECTIONS`,
      )
    }
  })

  return { errors, warnings, diagramCount: blocks.length, collectionCount: collections.size }
}

function main() {
  const { file, modelFile } = parseArgs(process.argv.slice(2))
  let result
  try {
    result = checkDiagrams({ file, modelFile })
  } catch (e) {
    console.error(`BŁĄD: ${e.message}`)
    process.exit(1)
  }
  for (const w of result.warnings) console.log(`OSTRZEŻENIE: ${w}`)
  for (const e of result.errors) console.error(`BŁĄD: ${e}`)
  console.log(`diagramy: ${result.diagramCount}, kolekcje w modelu: ${result.collectionCount}`)
  process.exit(result.errors.length > 0 ? 1 : 0)
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url)
if (isCli) main()
