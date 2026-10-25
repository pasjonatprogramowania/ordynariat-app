// N-10: generator szkicu wpisu CHANGELOG z historii commitów.
// Bez zależności: tylko node:child_process, node:fs i node:path.
//
// Wybór: bez release-please i podobnych botów, bo wymagają uprawnień do zapisu
// w repozytorium (a agent nie ma zgody na operacje w GitHubie, AGENTS.md § 3)
// i generują commity, których nikt nie czyta. Ten skrypt tylko wypisuje szkic —
// wpis poprawia człowiek i commituje jako docs(changelog).
//
// Użycie: node scripts/changelog.mjs --from <tag> --to <tag|HEAD> [--write]
// --write dopisuje sekcję po znaczniku <!-- RELEASES:START --> w CHANGELOG.md.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MARKER = '<!-- RELEASES:START -->'

// feat→Dodane, fix→Poprawione, perf→Wydajność, refactor→Zmienione,
// security→Bezpieczeństwo. docs/test/chore/ci pomijane po cichu.
const SECTION_BY_TYPE = {
  feat: 'added',
  fix: 'fixed',
  perf: 'performance',
  refactor: 'changed',
  security: 'security',
}

const SILENT_SKIP = new Set(['docs', 'test', 'chore', 'ci'])

const CONVENTIONAL_RE = /^(\w+)(?:\([^)]*\))?(!)?:\s*(.+)$/
const TASK_ID_RE = /\b[A-Z]{1,2}\d?-?\d{2,3}\b/

export function emptySections() {
  return { breaking: [], added: [], changed: [], fixed: [], security: [], performance: [], warnings: [] }
}

// Parsuje tekst w formacie `git log --pretty=%H|%s|%b` (jeden commit na linię;
// linie kontynuacji bez hasha dopisywane są do ciała poprzedniego commita).
export function parseCommits(text) {
  const sections = emptySections()
  const commits = []
  for (const line of String(text).split('\n')) {
    const match = /^([0-9a-f]{7,40})\|([^|]*)\|?(.*)$/.exec(line)
    if (match) {
      commits.push({ hash: match[1], subject: match[2], body: match[3].trim() })
    } else if (commits.length > 0 && line.trim() !== '') {
      commits[commits.length - 1].body += `\n${line.trim()}`
    }
  }
  for (const commit of commits) {
    const parsed = CONVENTIONAL_RE.exec(commit.subject.trim())
    if (!parsed) {
      sections.warnings.push(`pominięto commit ${commit.hash}: nieznany typ (${commit.subject.trim()})`)
      continue
    }
    const [, type, bang, description] = parsed
    if (SILENT_SKIP.has(type)) continue
    const section = SECTION_BY_TYPE[type]
    if (!section) {
      sections.warnings.push(`pominięto commit ${commit.hash}: nieznany typ (${type})`)
      continue
    }
    const fullText = `${commit.subject} ${commit.body}`
    const entry = `- ${description.trim()}${TASK_ID_RE.test(fullText) ? '' : ' [brak ID]'} (${commit.hash.slice(0, 7)})`
    if (/security/i.test(fullText)) {
      sections.security.push(entry)
    } else {
      sections[section].push(entry)
    }
    if (bang || /BREAKING[ -]CHANGE:/i.test(commit.body)) {
      sections.breaking.push(entry)
    }
  }
  return sections
}

const SECTION_TITLES = [
  ['breaking', 'Zmiany niekompatybilne'],
  ['added', 'Dodane'],
  ['changed', 'Zmienione'],
  ['fixed', 'Poprawione'],
  ['security', 'Bezpieczeństwo'],
  ['performance', 'Wydajność'],
]

// Szkic zawiera sekcję „Migracje i rollback", bo check-changelog.mjs jej wymaga.
export function renderDraft(sections, version, date) {
  const out = [`## [${version}] — ${date}`, '']
  for (const [key, title] of SECTION_TITLES) {
    if (sections[key].length === 0) continue
    out.push(`### ${title}`, '', ...sections[key], '')
  }
  out.push('### Migracje i rollback', '', '_do uzupełnienia ręcznie_', '')
  return out.join('\n')
}

export function collectLog(from, to) {
  return execFileSync('git', ['log', `${from}..${to}`, '--pretty=%H|%s|%b'], { cwd: ROOT, encoding: 'utf8' })
}

const isMainModule =
  process.argv[1] && relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/changelog.mjs'

if (isMainModule) {
  const args = process.argv.slice(2)
  const from = args[args.indexOf('--from') + 1]
  const to = args[args.indexOf('--to') + 1]
  const write = args.includes('--write')
  if (!from || !to) {
    console.error('Użycie: node scripts/changelog.mjs --from <tag> --to <tag|HEAD> [--write]')
    process.exit(2)
  }
  const sections = parseCommits(collectLog(from, to))
  for (const warning of sections.warnings) console.error(`ostrzeżenie: ${warning}`)
  const version = to === 'HEAD' ? 'nie-wydane' : String(to).replace(/^v/, '')
  const draft = renderDraft(sections, version, new Date().toISOString().slice(0, 10))
  if (write) {
    const file = join(ROOT, 'CHANGELOG.md')
    const content = readFileSync(file, 'utf8')
    if (!content.includes(MARKER)) {
      console.error(`brak znacznika ${MARKER} w CHANGELOG.md`)
      process.exit(2)
    }
    writeFileSync(file, content.replace(MARKER, `${MARKER}\n\n${draft}`))
  } else {
    console.log(draft)
  }
}
