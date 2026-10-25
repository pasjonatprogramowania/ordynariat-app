import { readFileSync, writeFileSync } from 'node:fs'
const pkg = JSON.parse(readFileSync('.gh-tmp/pkgs.json', 'utf8'))
const norm = (s) =>
  s
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
const byTitle = new Map(pkg.map((i) => [norm(i.title), i]))
const snapshot = {
  repo: 'pasjonatprogramowania/ordynariat-app',
  generatedAt: new Date().toISOString(),
  issues: {},
}
const { readdirSync } = await import('node:fs')
let mapped = 0
const missing = []
for (const f of readdirSync('docs/backlog/zadania')
  .filter((x) => /^Z-\d+\.md$/.test(x))
  .sort()) {
  const raw = readFileSync('docs/backlog/zadania/' + f, 'utf8')
  const h = raw.match(/^#\s*(Z-\d+)\s*[\u2014-]\s*(.+)$/m)
  if (!h) {
    missing.push(f)
    continue
  }
  const id = h[1].trim()
  const title = h[2].trim()
  const found = byTitle.get(norm(id + ' — ' + title))
  if (!found) {
    missing.push(id + ' (' + title.slice(0, 40) + ')')
    continue
  }
  snapshot.issues[id] = {
    number: found.number,
    url: 'https://github.com/pasjonatprogramowania/ordynariat-app/issues/' + found.number,
    title,
  }
  mapped++
}
writeFileSync('docs/backlog/.issues.json', JSON.stringify(snapshot, null, 2) + '\n')
const nums = Object.values(snapshot.issues).map((i) => i.number)
console.log('zmapowanych pakietow: ' + mapped + '/' + (mapped + missing.length))
if (nums.length) console.log('zakres numerow: #' + Math.min(...nums) + ' - #' + Math.max(...nums))
if (missing.length) console.log('BEZ MAPOWANIA: ' + missing.join('; '))
