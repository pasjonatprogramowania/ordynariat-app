// N-01: kontrola martwych linków w dokumentacji.
// Skanuje wszystkie pliki .md (poza HISTORICAL_PATHS) i sprawdza, czy każdy
// link względny wskazuje istniejący plik, a kotwica #sekcja — istniejący nagłówek.
// Kod wyjścia 1 przy martwym linku/kotwicy; wypisuje <plik>:<linia>: <problem>.
import { relative } from 'node:path'
import { ROOT, checkLinks, formatIssues, walkMarkdown } from './lib/docs.mjs'

export function checkDocsLinks({ root = ROOT, files } = {}) {
  const list = files ?? walkMarkdown(root)
  const issues = checkLinks({ files: list, root })
  return { exitCode: issues.length > 0 ? 1 : 0, issues }
}

const isMainModule =
  process.argv[1] && relative(ROOT, process.argv[1]).replaceAll('\\', '/') === 'scripts/check-docs-links.mjs'

if (isMainModule) {
  const { exitCode, issues } = checkDocsLinks()
  for (const line of formatIssues(issues)) console.log(line)
  process.exit(exitCode)
}
