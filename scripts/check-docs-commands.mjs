// N-01: kontrola komend z dokumentacji.
// Wyciąga z plików .md (poza historycznymi) wystąpienia `npm run <skrypt>`
// (także z `-w`/`--workspace <nazwa>`) i `node scripts/<plik>.mjs`, potem sprawdza:
// - czy skrypt istnieje w package.json (root albo wskazany workspace),
// - czy plik scripts/<plik>.mjs istnieje w repo.
// Kod wyjścia 1 przy brakującej komendzie; wypisuje <plik>:<linia>: <problem>.
// Zero zależności: tylko node:fs i node:path.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ROOT, isHistorical, readText, walkMarkdown } from './lib/docs.mjs'

// Epiki i pakiety backlogu opisują komendy zadań przyszłych (stan docelowy),
// a nie instrukcję wykonawczą — kontrola obejmuje dokumentację użytkową.
const SPEC_PATHS = ['docs/backlog/']

const NPM_RUN_RE = /npm\s+run\s+([A-Za-z0-9:_-]+)/g
const WORKSPACE_RE = /(?:^|\s)(?:-w|--workspace)(?:=|\s+)([^\s"'`]+)/
const NODE_SCRIPT_RE = /node\s+(scripts\/[^\s"'`)`]+\.m?js)/g

function loadScripts(packageFile) {
  try {
    const data = JSON.parse(readFileSync(packageFile, 'utf8'))
    return data.scripts && typeof data.scripts === 'object' ? data.scripts : {}
  } catch {
    return {}
  }
}

function loadWorkspaceScripts(root) {
  const map = new Map()
  for (const dir of ['apps', 'packages']) {
    let entries = []
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const packageFile = join(root, dir, entry.name, 'package.json')
      if (!existsSync(packageFile)) continue
      try {
        const data = JSON.parse(readFileSync(packageFile, 'utf8'))
        if (data.name) map.set(data.name, loadScripts(packageFile))
      } catch {
        // Nieparsowalny package.json workspace'a — pomijamy, root i tak jest sprawdzany.
      }
    }
  }
  return map
}

export function checkDocsCommands({ root = ROOT, files } = {}) {
  const list = files ?? walkMarkdown(root)
  const rootScripts = loadScripts(join(root, 'package.json'))
  const workspaces = loadWorkspaceScripts(root)
  const issues = []

  for (const file of list) {
    const rel = relative(root, file).replaceAll('\\', '/')
    if (isHistorical(rel) || SPEC_PATHS.some((prefix) => rel.startsWith(prefix))) continue
    const lines = readText(file).split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      for (const match of line.matchAll(NPM_RUN_RE)) {
        const script = match[1]
        const ws = line.match(WORKSPACE_RE)
        if (ws) {
          const name = ws[1]
          const scripts = workspaces.get(name)
          if (!scripts) {
            issues.push({ file, line: i + 1, message: `nieznany workspace: npm run ${script} (${name})` })
          } else if (!Object.hasOwn(scripts, script)) {
            issues.push({
              file,
              line: i + 1,
              message: `skrypt nie istnieje w workspace ${name}: npm run ${script}`,
            })
          }
        } else if (!Object.hasOwn(rootScripts, script)) {
          issues.push({ file, line: i + 1, message: `skrypt nie istnieje w package.json: npm run ${script}` })
        }
      }
      for (const match of line.matchAll(NODE_SCRIPT_RE)) {
        // Meta-składnia z placeholderem (np. `node scripts/<plik>.mjs` w opisie
        // konwencji) to nie komenda — pomijamy, żeby specyfikacja konwencji
        // nie failowała własnej kontroli.
        if (match[1].includes('<') || match[1].includes('>')) continue
        if (!existsSync(join(root, match[1]))) {
          issues.push({ file, line: i + 1, message: `plik nie istnieje: node ${match[1]}` })
        }
      }
    }
  }
  return { exitCode: issues.length > 0 ? 1 : 0, issues }
}

const isMainModule =
  process.argv[1] &&
  relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/check-docs-commands.mjs'

if (isMainModule) {
  const { exitCode, issues } = checkDocsCommands()
  for (const issue of issues) {
    console.log(`${relative(ROOT, issue.file).replaceAll('\\', '/')}:${issue.line}: ${issue.message}`)
  }
  process.exit(exitCode)
}
