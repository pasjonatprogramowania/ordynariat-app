// Kontrola prostego języka w przewodniku organizatora (N-07).
// Zero zależności: tylko node:fs i node:path.
// Użycie: node scripts/check-plain-polish.mjs [--root <katalog>]
// Kod 0 = brak naruszeń; kod 1 = co najmniej jedno naruszenie.
// Każde naruszenie wypisywane jest jako `<plik>:<linia>: <problem>`.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(join(fileURLToPath(import.meta.url), '..', '..'))
export const DOC_FILE = join('docs', 'przewodnik-organizatora.md')
export const LOCALE_FILE = join('apps', 'admin', 'src', 'locales', 'pl.json')
export const IMAGES_DIR = join('docs', 'przewodnik-organizatora', 'obrazy')

// Słowa żargonu. Dozwolone WYŁĄCZNIE w sekcji „Słowniczek"
// oraz w nazwach plików i adresach (linki, obrazki, kod).
export const FORBIDDEN_TERMS = [
  'commit',
  'deployment',
  'endpoint',
  'migracja',
  'repozytorium',
  'API',
  'kontener',
  'Docker',
  'service worker',
  'cache',
  'kontekst',
  'implementacja',
  'konfiguracja',
]

// Maksymalna liczba słów w jednym zdaniu (poza słowniczkiem,
// nagłówkami, tabelami, blokami kodu i listą kontrolną-nagłówkami).
export const MAX_WORDS_PER_SENTENCE = 20

// Minimalna liczba pozycji w słowniczku.
export const MIN_GLOSSARY_ROWS = 15

// Czasowniki w trybie rozkazującym na początek punktów listy
// kontrolnej „Przed wyjazdem". Listę rozszerzamy w razie potrzeby.
export const IMPERATIVE_VERBS = [
  'Sprawdź',
  'Wydrukuj',
  'Zadzwoń',
  'Przypomnij',
  'Zamknij',
  'Otwórz',
  'Wpisz',
  'Wybierz',
  'Zapisz',
  'Wyślij',
  'Zaloguj',
  'Dodaj',
  'Naciśnij',
  'Znajdź',
  'Usuń',
  'Zmień',
  'Zobacz',
  'Przeczytaj',
  'Odczekaj',
  'Potwierdź',
  'Przepisz',
  'Poproś',
  'Trzymaj',
]

export const GLOSSARY_HEADING_RE = /^##\s+.*słowniczek\s*$/i
export const CHECKLIST_HEADING_RE = /^##\s+.*przed wyjazdem\s*$/i
export const HEADING_RE = /^#{1,6}\s+/
export const TABLE_ROW_RE = /^\s*\|/
export const TABLE_SEPARATOR_RE = /^\s*\|[\s|:-]+\|\s*$/
export const LIST_MARKER_RE = /^\s*(?:[-*+]|\d+[.)])\s+/
export const REF_RE = /\(ekran:\s*["„]([^"”]+)["”]\s*→\s*przycisk\s*["„]([^"”]+)["”]\)/gu
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
export const ALLOWED_EMAIL_DOMAINS = ['example.com', 'example.org', 'example.net']
export const SUSPICIOUS_NAME_RE = /(real|prod(?!ukt)|prawdziw|dane[_-]?osob|pesel)/i

function rel(root, file) {
  return relative(root, file).replaceAll('\\', '/')
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function forbiddenPattern(term) {
  return new RegExp(`\\b${escapeRegExp(term)}\\b`, 'iu')
}

// Z linii usuwamy adresy (nawigacja, obrazki) i znaczniki kodu,
// bo FORBIDDEN_TERMS nie dotyczy nazw plików i adresów.
export function stripUrlsAndCode(line) {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
}

export function countWords(sentence) {
  return sentence
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => /[\p{L}\p{N}]/u.test(t)).length
}

export function splitSentences(text) {
  return text
    .split(/[.!?…]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function collectLocaleValues(node, out) {
  if (typeof node === 'string') {
    out.add(node)
    return
  }
  if (Array.isArray(node)) {
    for (const v of node) collectLocaleValues(v, out)
    return
  }
  if (node && typeof node === 'object') {
    for (const v of Object.values(node)) collectLocaleValues(v, out)
  }
}

export function readLocaleLabels(localeFile) {
  const values = new Set()
  collectLocaleValues(JSON.parse(readFileSync(localeFile, 'utf8')), values)
  return values
}

// Kontrola obrazków: nazwy nie sugerują prawdziwych danych,
// a e-maile w treści i w altach należą do example.com.
export function checkImages({ imagesDir, docText, root }) {
  const issues = []
  let files = []
  try {
    files = readdirSync(imagesDir).filter((f) => f.endsWith('.svg'))
  } catch {
    return issues
  }
  for (const f of files) {
    if (SUSPICIOUS_NAME_RE.test(f)) {
      issues.push({
        file: join(imagesDir, f),
        line: 0,
        message: `nazwa obrazka sugeruje prawdziwe dane: ${f}`,
      })
    }
    const text = readFileSync(join(imagesDir, f), 'utf8')
    for (const match of text.matchAll(EMAIL_RE)) {
      const domain = match[0].split('@')[1]?.toLowerCase() ?? ''
      if (!ALLOWED_EMAIL_DOMAINS.includes(domain)) {
        issues.push({
          file: join(imagesDir, f),
          line: 0,
          message: `adres spoza example.com w obrazku: ${match[0]}`,
        })
      }
    }
  }
  if (docText) {
    const lines = docText.split('\n')
    lines.forEach((line, index) => {
      for (const alt of line.matchAll(/!\[([^\]]*)\]/g)) {
        for (const match of alt[1].matchAll(EMAIL_RE)) {
          const domain = match[0].split('@')[1]?.toLowerCase() ?? ''
          if (!ALLOWED_EMAIL_DOMAINS.includes(domain)) {
            issues.push({
              file: null,
              line: index + 1,
              message: `adres spoza example.com w opisie obrazka: ${match[0]}`,
            })
          }
        }
        if (SUSPICIOUS_NAME_RE.test(alt[1])) {
          issues.push({
            file: null,
            line: index + 1,
            message: `opis obrazka sugeruje prawdziwe dane: ${alt[1]}`,
          })
        }
      }
    })
  }
  void root
  return issues
}

export function checkPlainPolish({ docFile, localeFile, imagesDir, root = ROOT } = {}) {
  const issues = []
  const docPath = docFile ?? join(root, DOC_FILE)
  const localePath = localeFile ?? join(root, LOCALE_FILE)
  const imgDir = imagesDir ?? join(root, IMAGES_DIR)
  const docName = rel(root, docPath)

  const text = readFileSync(docPath, 'utf8')
  const lines = text.split('\n')

  // Wyznacz zakres sekcji „Słowniczek" (do następnego nagłówka ##).
  let glossaryStart = -1
  let glossaryEnd = lines.length
  lines.forEach((line, index) => {
    if (GLOSSARY_HEADING_RE.test(line)) glossaryStart = index
    else if (glossaryStart !== -1 && glossaryEnd === lines.length && /^##\s+/.test(line)) {
      glossaryEnd = index
    }
  })

  // Wyznacz zakres listy kontrolnej „Przed wyjazdem".
  let checklistStart = -1
  let checklistEnd = lines.length
  lines.forEach((line, index) => {
    if (CHECKLIST_HEADING_RE.test(line)) checklistStart = index
    else if (checklistStart !== -1 && checklistEnd === lines.length && /^##\s+/.test(line)) {
      checklistEnd = index
    }
  })

  const inGlossary = (index) => glossaryStart !== -1 && index > glossaryStart && index < glossaryEnd
  const inChecklist = (index) => checklistStart !== -1 && index > checklistStart && index < checklistEnd

  let inFence = false
  lines.forEach((line, index) => {
    const lineNo = index + 1
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    if (HEADING_RE.test(line)) return
    if (TABLE_ROW_RE.test(line)) return
    if (inGlossary(index)) return

    const clean = stripUrlsAndCode(line)

    for (const term of FORBIDDEN_TERMS) {
      if (forbiddenPattern(term).test(clean)) {
        issues.push({ file: docPath, line: lineNo, message: `zakazane słowo "${term}"` })
      }
    }

    const body = LIST_MARKER_RE.test(clean) ? clean.replace(LIST_MARKER_RE, '') : clean
    for (const sentence of splitSentences(body)) {
      const words = countWords(sentence)
      if (words > MAX_WORDS_PER_SENTENCE) {
        issues.push({
          file: docPath,
          line: lineNo,
          message: `zdanie ma ${words} słów (limit ${MAX_WORDS_PER_SENTENCE})`,
        })
      }
    }

    if (inChecklist(index) && LIST_MARKER_RE.test(clean)) {
      const item = clean.replace(LIST_MARKER_RE, '').trim()
      const first = item.replace(/^["„”*_\s]+/, '').split(/\s+/)[0] ?? ''
      if (!IMPERATIVE_VERBS.includes(first)) {
        issues.push({
          file: docPath,
          line: lineNo,
          message: `punkt listy kontrolnej nie zaczyna się od czasownika w trybie rozkazującym: "${first}"`,
        })
      }
    }
  })

  // Słowniczek: co najmniej 15 wierszy danych w tabeli.
  if (glossaryStart === -1) {
    issues.push({ file: docPath, line: 1, message: 'brak sekcji „Słowniczek"' })
  } else {
    let rows = 0
    let headerSeen = false
    for (let i = glossaryStart + 1; i < glossaryEnd; i += 1) {
      const line = lines[i]
      if (!TABLE_ROW_RE.test(line) || TABLE_SEPARATOR_RE.test(line)) continue
      if (!headerSeen) {
        headerSeen = true
        continue
      }
      rows += 1
    }
    if (rows < MIN_GLOSSARY_ROWS) {
      issues.push({
        file: docPath,
        line: glossaryStart + 1,
        message: `słowniczek ma ${rows} pozycji (minimum ${MIN_GLOSSARY_ROWS})`,
      })
    }
  }

  // Odwołania do ekranów: etykieta przycisku musi istnieć w pl.json.
  let labels = new Set()
  try {
    labels = readLocaleLabels(localePath)
  } catch {
    issues.push({ file: localePath, line: 1, message: 'nie można odczytać pliku locale' })
  }
  if (labels.size > 0) {
    lines.forEach((line, index) => {
      const clean = stripUrlsAndCode(line)
      for (const match of clean.matchAll(REF_RE)) {
        const button = match[2]
        if (!labels.has(button)) {
          issues.push({
            file: docPath,
            line: index + 1,
            message: `etykieta przycisku nie istnieje w pl.json: "${button}"`,
          })
        }
      }
    })
  }

  for (const issue of checkImages({ imagesDir: imgDir, docText: text, root })) {
    issues.push({
      file: issue.file ?? docPath,
      line: issue.line || 1,
      message: issue.message,
    })
  }

  issues.sort((a, b) => a.line - b.line)
  return { exitCode: issues.length > 0 ? 1 : 0, issues, docName }
}

function main() {
  const args = process.argv.slice(2)
  let root = ROOT
  const rootIndex = args.indexOf('--root')
  if (rootIndex !== -1 && args[rootIndex + 1]) root = resolve(args[rootIndex + 1])

  let result
  try {
    result = checkPlainPolish({ root })
  } catch (error) {
    process.stderr.write(`check-plain-polish: ${error.message}\n`)
    process.exitCode = 1
    return
  }
  for (const issue of result.issues) {
    const name = rel(root, issue.file)
    process.stdout.write(`${name}:${issue.line}: ${issue.message}\n`)
  }
  process.exitCode = result.exitCode
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
