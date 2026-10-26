// N-10: kontrola, że każdy tag v* ma wpis w CHANGELOG.md.
// Bez zależności: tylko node:child_process, node:fs i node:path.
// Kod 1, gdy tag nie ma wpisu; wypisuje `tag vX: brak wpisu w CHANGELOG.md`.
// Uproszczenie: sekcja „Migracje i rollback" jest wymagana dla każdego wpisu
// od wersji 0.1.0, bo 0.1.0 zawiera migracje.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const ENTRY_RE = /^## \[([^\]]+)\]\s*[—–-]\s*(\d{4}-\d{2}-\d{2})/gm

function parseEntries(changelog) {
  const entries = new Map()
  const matches = [...changelog.matchAll(ENTRY_RE)]
  for (let i = 0; i < matches.length; i += 1) {
    const body = changelog.slice(matches[i].index, matches[i + 1]?.index)
    entries.set(matches[i][1], { date: matches[i][2], body })
  }
  return entries
}

function versionAtLeast(version, min) {
  const parse = (v) =>
    String(v)
      .split('.')
      .map((n) => Number(n) || 0)
  const [a, b] = [parse(version), parse(min)]
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

export function listTags({ root = ROOT } = {}) {
  try {
    const out = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' })
    return out
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

// tags wstrzykiwane, żeby testy nie zależały od prawdziwych tagów repo.
export function checkChangelog({ root = ROOT, tags } = {}) {
  const list = tags ?? listTags({ root })
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  const entries = parseEntries(changelog)
  const issues = []
  for (const tag of list) {
    const version = tag.replace(/^v/, '')
    const entry = entries.get(version)
    if (!entry) {
      issues.push({ tag, message: `tag ${tag}: brak wpisu w CHANGELOG.md` })
      continue
    }
    if (versionAtLeast(version, '0.1.0') && !/migracje i rollback/i.test(entry.body)) {
      issues.push({ tag, message: `tag ${tag}: wpis bez sekcji „Migracje i rollback"` })
    }
  }
  return { exitCode: issues.length > 0 ? 1 : 0, issues, tagCount: list.length }
}

const isMainModule =
  process.argv[1] && relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/check-changelog.mjs'

if (isMainModule) {
  const { exitCode, issues, tagCount } = checkChangelog()
  console.log(`tagów: ${tagCount}`)
  for (const issue of issues) console.log(issue.message)
  process.exit(exitCode)
}
