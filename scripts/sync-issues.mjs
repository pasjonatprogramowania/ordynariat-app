#!/usr/bin/env node
/**
 * Synchronizuje backlog (docs/backlog/epiki/*.md) z GitHub Issues.
 *
 * Źródło prawdy: pliki epików. Każdy epik ma:
 *   - tabelę "Podsumowanie zadań": | ID | Zadanie | Zależy od | Rozmiar | Pliki |
 *   - sekcje zadań: "## <ID> — <tytuł>" z polami **Cel**, **Zależy od**, **ADR** itd.
 *
 * Użycie:
 *   node scripts/sync-issues.mjs --dry-run     # pokaż plan (domyślnie, nic nie wysyła)
 *   ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs
 *   ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --only B-04
 *   ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --force
 *
 * Zasady (AGENTS.md § 3): skrypt nie uruchamia się sam i domyślnie nic nie wysyła.
 * Bez ALLOW_GH_WRITE=1 działa w trybie próbnym.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EPICS_DIR = join(ROOT, 'docs', 'backlog', 'epiki')
const SNAPSHOT = join(ROOT, 'docs', 'backlog', '.issues.json')
const REPO = 'pasjonatprogramowania/ordynariat-app'

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const valueOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }

const ALLOWED = process.env.ALLOW_GH_WRITE === '1'
const FORCE = has('--force')
const ONLY = valueOf('--only')
const DRY = has('--dry-run') || !ALLOWED

// --- etykiety -------------------------------------------------------------
const EPIC_LABEL = {
  E1: 'epik:E1-fundament', E2: 'epik:E2-frontend-pielgrzym', E3: 'epik:E3-panel-admina',
  E4: 'epik:E4-pwa-wydajnosc', E5: 'epik:E5-backend-dane', E6: 'epik:E6-jakosc-testy',
  E7: 'epik:E7-devops', E8: 'epik:E8-bezpieczenstwo', E9: 'epik:E9-dokumentacja',
}
const LABEL_COLORS = {
  'epik:E1-fundament': '35444C', 'epik:E2-frontend-pielgrzym': '1f6feb',
  'epik:E3-panel-admina': '6f42c1', 'epik:E4-pwa-wydajnosc': '0e8a16',
  'epik:E5-backend-dane': 'b60205', 'epik:E6-jakosc-testy': 'fbca04',
  'epik:E7-devops': '5319e7', 'epik:E8-bezpieczenstwo': 'd93f0b',
  'epik:E9-dokumentacja': '0075ca',
  'rozmiar:S': 'c2e0c6', 'rozmiar:M': 'fef2c0', 'rozmiar:L': 'f9d0c4',
  'wymaga-ADR': 'b4a7d6', 'blokuje-inne': 'e99695', 'dane-osobowe': 'd4c5f9',
  'dobry-start': '7057ff',
}

const gh = (args, { json = false } = {}) => {
  const out = execFileSync('gh', args, {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_SYSTEM: 'NUL' },
  })
  return json ? JSON.parse(out) : out
}

// --- parsowanie epików ----------------------------------------------------
const clean = (s) => s.replace(/\*\*/g, '').replace(/`/g, '').trim()
const unquote = (s) => s.trim().replace(/^["']|["']$/g, '')

function parseEpic(file) {
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const epicMatch = raw.match(/^#\s*(E\d+)\s*[—\-]\s*(.+)$/m)
  if (!epicMatch) throw new Error(`${file}: brak nagłówka "# E<n> — tytuł"`)
  const epic = epicMatch[1]
  const epicTitle = epicMatch[2].trim()
  const fileName = file.split(/[\\/]/).pop()

  // tabela podsumowania
  const summary = new Map()
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\|\s*([A-Z]-?\d+[A-Za-z0-9-]*)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|\s*$/)
    if (!m) continue
    const id = m[1].trim()
    if (id === 'ID') continue
    summary.set(id, {
      title: clean(m[2]),
      depends_on: clean(m[3]) === '—' || clean(m[3]) === '-' ? [] : clean(m[3]).split(',').map((s) => s.trim().replace(/^(F|B|A|E3|P|T|D|R|N)-/, (x) => x + '-')).filter(Boolean),
      size: clean(m[4]),
      files: clean(m[5]),
    })
  }

  // sekcje zadań — podział po nagłówkach "## <ID> — ..."
  const sectionRe = /^##\s+([A-Z]-?\d+[A-Za-z0-9-]*)\s*[—\-]\s*(.+)$/gm
  const marks = []
  let m
  while ((m = sectionRe.exec(raw)) !== null) marks.push({ id: m[1].trim(), title: m[2].trim(), index: m.index, end: sectionRe.lastIndex })
  const tasks = []
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]
    const bodyEnd = i + 1 < marks.length ? marks[i + 1].index : raw.length
    let body = raw.slice(cur.end, bodyEnd).replace(/\r?\n---\s*$/, '').trim()
    const meta = summary.get(cur.id) ?? {}
    const depField = body.match(/\*\*Zależy od:\*\*\s*(.+)/)
    let depends_on = meta.depends_on ?? []
    if (depField) {
      const t = clean(depField[1])
      if (t === '—' || t === '-' || t === '') depends_on = []
      else depends_on = t.split(',').map((s) => s.trim()).filter((s) => /^[A-Z]-?\d+/.test(s))
    }
    const adrField = body.match(/\*\*ADR:\*\*\s*(.+)/)
    const adr = adrField ? clean(adrField[1]) : ''
    const steps = (body.match(/^\d+\.\s/gm) ?? []).length
    const size = ['S', 'M', 'L'].includes(meta.size) ? meta.size : steps > 9 ? 'L' : steps > 5 ? 'M' : 'S'
    tasks.push({ id: cur.id, title: cur.title, epic, epicTitle, size, depends_on, body, adr, file: fileName })
  }
  return { epic, epicTitle, tasks }
}

if (!existsSync(EPICS_DIR)) { console.error(`Brak katalogu ${EPICS_DIR}`); process.exit(1) }
const epicFiles = readdirSync(EPICS_DIR).filter((f) => /^E\d+-.*\.md$/.test(f)).sort()
if (!epicFiles.length) { console.error('Brak plików epików w docs/backlog/epiki/'); process.exit(1) }

const parsed = epicFiles.map((f) => parseEpic(join(EPICS_DIR, f)))
const tasks = parsed.flatMap((p) => p.tasks)
const byId = new Map(tasks.map((t) => [t.id, t]))

// zależności między epikami — wynikają z sekcji "Zależne epiki" i logiki projektu
const EPIC_DEPS = {
  E1: [], E2: ['E1'], E3: ['E1'], E4: ['E2'], E5: ['E1'],
  E6: ['E1', 'E2', 'E3'], E7: ['E1'], E8: ['E5'], E9: [],
}
for (const t of tasks) {
  for (const depEpic of EPIC_DEPS[t.epic] ?? []) {
    if (t.depends_on.length) continue // jeśli ma jawne zależności, szanujemy je
    const anchor = tasks.find((x) => x.epic === depEpic)
    if (anchor) t.depends_on = [anchor.id]
  }
}

// --- walidacja ------------------------------------------------------------
const problems = []
const ids = tasks.map((t) => t.id)
for (const d of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`zduplikowane ID: ${d}`)
for (const t of tasks) {
  for (const dep of t.depends_on) if (!byId.has(dep)) problems.push(`${t.id}: zależy od nieistniejącego "${dep}"`)
  if (!EPIC_LABEL[t.epic]) problems.push(`${t.id}: nieznany epik "${t.epic}"`)
}
if (problems.length) { console.error('BŁĘDY W BACKLOGU:'); problems.forEach((p) => console.error('  - ' + p)); process.exit(1) }

// --- kolejność topologiczna ----------------------------------------------
const ordered = []; const seen = new Set()
const visit = (t, stack = []) => {
  if (!t || seen.has(t.id)) return
  if (stack.includes(t.id)) throw new Error(`cykl zależności: ${[...stack, t.id].join(' -> ')}`)
  for (const d of t.depends_on) visit(byId.get(d), [...stack, t.id])
  seen.add(t.id); ordered.push(t)
}
for (const t of tasks) visit(t)

const snapshot = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, 'utf8')) : { repo: REPO, issues: {} }
snapshot.repo = REPO; snapshot.issues ??= {}

const wanted = ONLY ? ordered.filter((t) => t.id === ONLY) : ordered
if (ONLY && !wanted.length) { console.error(`Nie znaleziono zadania ${ONLY}`); process.exit(1) }

function ensureLabels(labels) {
  if (DRY) return
  for (const name of labels) {
    try { gh(['label', 'create', name, '--repo', REPO, '--color', LABEL_COLORS[name] ?? 'ededed', '--description', 'Backlog Ordynariat App', '--force']) }
    catch { /* istnieje lub brak uprawnień */ }
  }
}

const created = []
for (const t of wanted) {
  const existing = snapshot.issues[t.id]
  if (existing && !FORCE) { console.log(`= ${t.id}  #${existing.number}  (istnieje)`); continue }

  const labels = [EPIC_LABEL[t.epic], `rozmiar:${t.size}`]
  if (/wymaga nowego ADR/i.test(t.adr)) labels.push('wymaga-ADR')
  if (/RODO|dane osobowe|zdrowi/i.test(t.body)) labels.push('dane-osobowe')
  if (/Parser|scaffold|szkielet|konfiguracj/i.test(t.title)) labels.push('dobry-start')
  const blocks = tasks.filter((x) => x.depends_on.includes(t.id)).map((x) => x.id)
  if (blocks.length >= 3) labels.push('blokuje-inne')

  let body = `> Zadanie \`${t.id}\` · epik **${t.epic} — ${t.epicTitle}** · rozmiar **${t.size}** · źródło: [\`docs/backlog/epiki/${t.file}\`](https://github.com/${REPO}/blob/master/docs/backlog/epiki/${t.file})\n>\n> Zasady pracy: [AGENTS.md](https://github.com/${REPO}/blob/master/AGENTS.md) · **dowód wykonania jest obowiązkowy**.\n\n${t.body}`
  if (t.adr) body += `\n\n---\n\n**ADR:** ${t.adr}`
  if (t.depends_on.length) {
    body += `\n\n### Zależy od\n\n` + t.depends_on.map((d) => {
      const n = snapshot.issues[d]?.number
      return n ? `- [ ] #${n} — \`${d}\` ${byId.get(d)?.title ?? ''}` : `- [ ] \`${d}\` ${byId.get(d)?.title ?? ''} *(issue jeszcze nie utworzone)*`
    }).join('\n')
  }
  if (blocks.length) body += `\n\n### Blokuje\n\n` + blocks.map((b) => `- \`${b}\` ${byId.get(b)?.title ?? ''}`).join('\n')

  if (DRY) { console.log(`+ ${t.id.padEnd(6)} [${t.size}] ${t.title.slice(0, 72)}`); created.push(t.id); continue }

  ensureLabels(labels)
  const res = gh(['api', `repos/${REPO}/issues`, '-X', 'POST',
    '-f', `title=${t.id} — ${t.title}`, '-f', `body=${body}`,
    ...labels.flatMap((l) => ['-f', `labels[]=${l}`])], { json: true })
  snapshot.issues[t.id] = { number: res.number, url: res.html_url, title: t.title }
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2) + '\n')
  console.log(`+ ${t.id}  #${res.number}  ${t.title}`)
  created.push(t.id)
}

// --- domknięcie zależności (numery issue znane dopiero po utworzeniu) -----
if (!DRY) {
  for (const t of wanted) {
    const issue = snapshot.issues[t.id]
    if (!issue || !t.depends_on.length) continue
    if (!t.depends_on.every((d) => snapshot.issues[d]?.number)) continue
    if (t.depends_on.every((d) => issue.deps_done?.includes(d))) continue
    const current = gh(['api', `repos/${REPO}/issues/${issue.number}`, '--jq', '.body'])
    const list = t.depends_on.map((d) => `- [ ] #${snapshot.issues[d].number} — \`${d}\` ${byId.get(d)?.title ?? ''}`).join('\n')
    const updated = /### Zależy od/.test(current)
      ? current.replace(/### Zależy od[\s\S]*?(?=\n### |\n*$)/, `### Zależy od\n\n${list}\n`)
      : current + `\n\n### Zależy od\n\n${list}`
    gh(['api', `repos/${REPO}/issues/${issue.number}`, '-X', 'PATCH', '-f', `body=${updated}`])
    snapshot.issues[t.id].deps_done = t.depends_on
    writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2) + '\n')
    console.log(`~ ${t.id}  #${issue.number}  zależności: ${t.depends_on.join(', ')}`)
  }
}

const perEpic = parsed.map((p) => `  ${p.epic}: ${p.tasks.length} zadań — ${p.epicTitle}`).join('\n')
console.log(`\nEpiki:\n${perEpic}`)
console.log(`\nzadań razem: ${tasks.length}`)
console.log(`utworzonych w tym przebiegu: ${created.length}`)
console.log(`tryb: ${DRY ? 'DRY-RUN — nic nie wysłano' : 'ZAPIS DO GITHUB'}`)
if (DRY && !ALLOWED) console.log('\nAby utworzyć issues: ALLOW_GH_WRITE=1 (wymaga zgody człowieka — AGENTS.md § 3).')
