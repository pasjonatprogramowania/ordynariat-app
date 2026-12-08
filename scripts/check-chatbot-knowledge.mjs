// Kontrola bazy wiedzy asystenta (#362): każda trasa pielgrzyma ma sekcję `route:`,
// każda sekcja wskazuje istniejącą trasę, każda etykieta w „cudzysłowie” istnieje w pl.json.
// Zero zależności: tylko node:fs i node:path.
// Użycie: node scripts/check-chatbot-knowledge.mjs
// Kod 0 = brak naruszeń; kod 1 = co najmniej jedno naruszenie.
// Każde naruszenie wypisywane jest jako `<plik>:<linia>: <problem>`.
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(join(fileURLToPath(import.meta.url), '..', '..'))
export const ROUTER_FILE = join('apps', 'web', 'src', 'router', 'index.ts')
export const LOCALE_FILE = join('apps', 'web', 'src', 'locales', 'pl.json')
export const KNOWLEDGE_FILE = join(
  'apps',
  'web',
  'src',
  'features',
  'assistant',
  'knowledge',
  'chatbot-knowledge.md',
)

/** Trasy z routera. Trasa z `redirect` albo `knowledge: false` nie wymaga sekcji w bazie wiedzy. */
export function parseRoutes(source) {
  const routes = []
  source.split('\n').forEach((line, index) => {
    const match = /(?:^|[{\s])path:\s*'([^']+)'/.exec(line)
    if (match) routes.push({ path: match[1], line: index + 1, block: [line] })
    else routes.at(-1)?.block.push(line)
  })
  return routes.map(({ path, line, block }) => {
    const text = block.join('\n')
    return { path, line, needsSection: !/redirect:/.test(text) && !/knowledge:\s*false/.test(text) }
  })
}

/** Sekcje `## …` z opcjonalną linią `route: /sciezka` (pierwsza w sekcji). */
export function parseSections(markdown) {
  const sections = []
  markdown.split('\n').forEach((line, index) => {
    if (line.startsWith('## ')) {
      sections.push({ title: line.slice(3).trim(), line: index + 1, route: undefined })
      return
    }
    const match = /^route:\s*(\S+)\s*$/.exec(line)
    const current = sections.at(-1)
    if (match && current && current.route === undefined) current.route = match[1]
  })
  return sections
}

/** Etykiety w polskim cudzysłowie „…” wraz z numerem linii. */
export function extractLabels(markdown) {
  const labels = []
  markdown.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(/„([^”\n]+)”/g)) labels.push({ text: match[1], line: index + 1 })
  })
  return labels
}

/** Napisy z pl.json: cała wartość oraz cytowane w niej fragmenty „…”. */
export function localeValues(node, out = new Set()) {
  if (typeof node === 'string') {
    out.add(node)
    for (const match of node.matchAll(/„([^”]+)”/g)) out.add(match[1])
  } else if (node && typeof node === 'object') {
    Object.values(node).forEach((child) => localeValues(child, out))
  }
  return out
}

function readRequired(root, file, issues) {
  try {
    return readFileSync(join(root, file), 'utf8')
  } catch {
    issues.push({ file, line: 1, problem: 'brak pliku' })
    return null
  }
}

/** Uruchamia wszystkie kontrole na katalogu `root`. Zwraca kod wyjścia i listę naruszeń. */
export function checkChatbotKnowledge({ root = ROOT } = {}) {
  const issues = []
  const router = readRequired(root, ROUTER_FILE, issues)
  const locale = readRequired(root, LOCALE_FILE, issues)
  const knowledge = readRequired(root, KNOWLEDGE_FILE, issues)
  if (router === null || locale === null || knowledge === null) return { exitCode: 1, issues }

  const routes = parseRoutes(router)
  if (routes.length === 0) {
    issues.push({ file: ROUTER_FILE, line: 1, problem: 'nie znaleziono żadnej trasy w routerze' })
  }
  const sections = parseSections(knowledge)
  const routePaths = new Set(routes.map((route) => route.path))

  for (const route of routes.filter((item) => item.needsSection)) {
    if (!sections.some((section) => section.route === route.path)) {
      issues.push({
        file: ROUTER_FILE,
        line: route.line,
        problem: `brak sekcji z „route: ${route.path}” dla trasy ${route.path}`,
      })
    }
  }
  for (const section of sections) {
    if (section.route !== undefined && !routePaths.has(section.route)) {
      issues.push({
        file: KNOWLEDGE_FILE,
        line: section.line,
        problem: `sekcja „${section.title}” wskazuje na nieistniejącą trasę ${section.route}`,
      })
    }
  }

  const values = localeValues(JSON.parse(locale))
  for (const label of extractLabels(knowledge)) {
    if (!values.has(label.text)) {
      issues.push({
        file: KNOWLEDGE_FILE,
        line: label.line,
        problem: `etykieta „${label.text}” nie istnieje w pl.json`,
      })
    }
  }

  return { exitCode: issues.length > 0 ? 1 : 0, issues }
}

const isMainModule =
  process.argv[1] &&
  relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/check-chatbot-knowledge.mjs'

if (isMainModule) {
  const { exitCode, issues } = checkChatbotKnowledge()
  for (const issue of issues)
    console.log(`${issue.file.replaceAll('\\', '/')}:${issue.line}: ${issue.problem}`)
  process.exit(exitCode)
}
