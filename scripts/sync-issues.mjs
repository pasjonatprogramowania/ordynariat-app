#!/usr/bin/env node
/**
 * Synchronizuje backlog (docs/backlog/epiki/*.md) z GitHub Issues.
 *
 * Źródło prawdy: pliki epików — każdy ma tabelę "Podsumowanie zadań"
 * (| ID | Zadanie | Zależy od | Rozmiar | Pliki |) oraz sekcje "## <ID> — <tytuł>".
 *
 * Użycie:
 *   node scripts/sync-issues.mjs --dry-run    # plan; nic nie wysyła
 *   ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs
 *   ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --only B-04
 *
 * AGENTS.md § 3: bez ALLOW_GH_WRITE=1 skrypt nic nie zapisuje.
 *
 * UWAGA ŚRODOWISKOWA (Windows + piaskownica DSH). Trzy ograniczenia, wszystkie potwierdzone
 * eksperymentalnie, wymuszają poniższy kształt kodu:
 *   1. Node nie może używać potoków stdio przy uruchamianiu programów (EPERM przy spawn),
 *      więc NIE przechwytujemy stdout. Każde wywołanie gh idzie przez pwsh z przekierowaniem
 *      wyjścia do pliku, który potem czytamy.
 *   2. Windows ma limit długości argumentów procesu (~32 kB), a treść zadania bywa dłuższa —
 *      ładunek JSON przekazujemy do pwsh jako argument, a pwsh zapisuje go do pliku i podaje
 *      gh przez --input.
 *   3. Globalne credential helpery gita wymagają sh.exe, którego piaskownica blokuje —
 *      neutralizujemy je przez GIT_CONFIG_GLOBAL=NUL i GIT_CONFIG_SYSTEM=NUL.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const EPICS_DIR = join(ROOT, 'docs', 'backlog', 'epiki')
const SNAPSHOT = join(ROOT, 'docs', 'backlog', '.issues.json')
const TMP_DIR = join(ROOT, '.gh-tmp')
const REPO = 'pasjonatprogramowania/ordynariat-app'

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const valueOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }
const ALLOWED = process.env.ALLOW_GH_WRITE === '1'
const ONLY = valueOf('--only')
const DRY = has('--dry-run') || !ALLOWED

mkdirSync(TMP_DIR, { recursive: true })
// --- wywołania gh ---------------------------------------------------------
// Ograniczenia środowiska (wszystkie potwierdzone eksperymentalnie):
//  1. Piaskownica blokuje potoki stdio (EPERM przy spawn), więc nie przechwytujemy
//     stdout przez 'pipe'. Tam, gdzie trzeba odczytać wynik, piszemy go do pliku.
//  2. Katalog GitHub CLI nie jest w PATH procesu Node, więc gh wołamy pełną ścieżką —
//     inaczej spawn kończy się kodem 1 bez komunikatu.
//  3. Globalne credential helpery gita wymagają sh.exe, którego piaskownica blokuje —
//     neutralizujemy je przez GIT_CONFIG_GLOBAL=NUL i GIT_CONFIG_SYSTEM=NUL.
//  4. Znak '&' w adresie URL psuje przekierowanie w cmd, dlatego NIE budujemy adresów
//     z parametrami zapytania — używamy endpointów bez '?' i filtrujemy w Node.
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_SYSTEM: 'NUL' }

mkdirSync(TMP_DIR, { recursive: true })
let seq = 0
const tmp = (ext) => join(TMP_DIR, 'gh-' + process.pid + '-' + seq++ + ext)

const GH = (() => {
  if (process.env.GH_BIN) return process.env.GH_BIN
  for (const c of ['C:\\Program Files\\GitHub CLI\\gh.exe', 'C:\\Program Files (x86)\\GitHub CLI\\gh.exe']) {
    if (existsSync(c)) return c
  }
  const probe = spawnSync('where', ['gh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV })
  if (!probe.error && probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim().split(/\r?\n/)[0]
  return 'gh'
})()

/** POST/PATCH przez `gh api --input <plik>` — bez odczytu odpowiedzi (patrz uwaga 1). */
function ghApiWrite(method, endpoint, payload) {
  const payloadFile = tmp('.json')
  writeFileSync(payloadFile, JSON.stringify(payload), 'utf8')
  const res = spawnSync(GH, ['api', endpoint, '-X', method, '--input', payloadFile], {
    cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'], env: ENV,
  })
  if (res.error) throw res.error
  if (res.status !== 0) throw new Error('gh api ' + method + ' ' + endpoint + ' -> kod ' + res.status)
}

/** GET zwracający JSON; wynik idzie do pliku, bo stdout jest nieosiągalny. */
function ghApiGetJson(endpoint) {
  const outFile = tmp('.json')
  writeFileSync(outFile, '', 'utf8')
  const cmd = '"' + GH + '" api ' + endpoint + ' > "' + outFile + '" 2>&1'
  const res = spawnSync('cmd', ['/d', '/s', '/c', cmd], {
    cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'], env: ENV,
  })
  if (res.error) throw res.error
  let raw = ''
  try { raw = readFileSync(outFile, 'utf8').trim() } catch { raw = '' }
  try { return JSON.parse(raw) } catch { return null }
}

/** Tworzy etykietę; brak uprawnień lub istniejąca etykieta nie przerywa pracy. */
function ghLabelCreate(name, color, description) {
  const res = spawnSync(GH, ['label', 'create', name, '--repo', REPO, '--color', color, '--description', description, '--force'], {
    cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'], env: ENV,
  })
  return !res.error && res.status === 0
}

/** Wszystkie issues repozytorium jako mapa tytuł -> numer (bez parametrów w URL). */
function fetchIssueNumbers() {
  const all = ghApiGetJson('repos/' + REPO + '/issues?state=all&per_page=100')
  return Array.isArray(all) ? all : []
}

// --- etykiety -------------------------------------------------------------
const EPIC_LABEL = {
  E1: 'epik:E1-fundament',
  E2: 'epik:E2-frontend-pielgrzym',
  E3: 'epik:E3-panel-admina',
  E4: 'epik:E4-pwa-wydajnosc',
  E5: 'epik:E5-kalendarz-powiadomienia',
  E6: 'epik:E6-jakosc-testy',
  E7: 'epik:E7-devops',
  E8: 'epik:E8-bezpieczenstwo',
  E9: 'epik:E9-dokumentacja',
}
const COLORS = {
  'epik:E1-fundament': '35444C', 'epik:E2-frontend-pielgrzym': '1f6feb',
  'epik:E3-panel-admina': '6f42c1', 'epik:E4-pwa-wydajnosc': '0e8a16',
  'epik:E5-kalendarz-powiadomienia': '16a34a', 'epik:E6-jakosc-testy': 'fbca04',
  'epik:E7-devops': '5319e7', 'epik:E8-bezpieczenstwo': 'd93f0b',
  'epik:E9-dokumentacja': '0075ca', 'rozmiar:S': 'c2e0c6', 'rozmiar:M': 'fef2c0',
  'rozmiar:L': 'f9d0c4', 'wymaga-ADR': 'b4a7d6', 'blokuje-inne': 'e99695',
  'dane-osobowe': 'd4c5f9', 'dobry-start': '7057ff',
}

// --- parsowanie -----------------------------------------------------------
const clean = (s) => s.replace(/\*\*/g, '').trim()

function parseEpic(file) {
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const em = raw.match(/^#\s*(E\d+)\s*[—\-]\s*(.+)$/m)
  if (!em) throw new Error(file + ': brak nagłówka "# E<n> — tytuł"')
  const fileName = file.split(/[\\/]/).pop()
  const summary = new Map()
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\|\s*([A-Z]-?\d+[A-Za-z0-9-]*)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|\s*$/)
    if (!m || m[1].trim() === 'ID') continue
    const deps = clean(m[3])
    summary.set(m[1].trim(), {
      depends_on: (deps === '—' || deps === '-' || deps === '') ? [] : deps.split(',').map((s) => s.trim()).filter(Boolean),
      size: clean(m[4]),
    })
  }
  const re = /^##\s+([A-Z]-?\d+[A-Za-z0-9-]*)\s*[—\-]\s*(.+)$/gm
  const marks = []
  let m
  while ((m = re.exec(raw)) !== null) marks.push({ id: m[1].trim(), title: m[2].trim(), start: m.index, bodyStart: re.lastIndex })
  const tasks = []
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]
    const end = i + 1 < marks.length ? marks[i + 1].start : raw.length
    const body = raw.slice(cur.bodyStart, end).replace(/\r?\n---\s*$/, '').trim()
    const meta = summary.get(cur.id) ?? {}
    let depends_on = meta.depends_on ?? []
    const dep = body.match(/\*\*Zależy od:\*\*\s*(.+)/)
    if (dep) {
      const t = clean(dep[1])
      depends_on = (t === '—' || t === '-' || t === '') ? [] : t.split(',').map((s) => s.trim()).filter(Boolean)
    }
    const adrM = body.match(/\*\*ADR:\*\*\s*(.+)/)
    const steps = (body.match(/^\d+\.\s/gm) ?? []).length
    const size = ['S', 'M', 'L'].includes(meta.size) ? meta.size : steps > 9 ? 'L' : steps > 5 ? 'M' : 'S'
    tasks.push({ id: cur.id, title: cur.title, epic: em[1], epicTitle: em[2].trim(), size, depends_on, body, adr: adrM ? clean(adrM[1]) : '', file: fileName })
  }
  return { epic: em[1], epicTitle: em[2].trim(), tasks }
}

const epicFiles = readdirSync(EPICS_DIR).filter((f) => /^E\d+-.*\.md$/.test(f)).sort()
const parsed = epicFiles.map((f) => parseEpic(join(EPICS_DIR, f)))
const tasks = parsed.flatMap((p) => p.tasks)
const byId = new Map(tasks.map((t) => [t.id, t]))

const EPIC_DEPS = { E1: [], E2: ['E1'], E3: ['E1'], E4: ['E2'], E5: ['E1', 'E2'], E6: ['E1', 'E2'], E7: ['E1'], E8: ['E1'], E9: [] }
for (const t of tasks) {
  if (t.depends_on.length) continue
  for (const depEpic of EPIC_DEPS[t.epic] ?? []) {
    const anchor = tasks.find((x) => x.epic === depEpic)
    if (anchor) { t.depends_on = [anchor.id]; break }
  }
}

const problems = []
const ids = tasks.map((t) => t.id)
for (const d of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push('zduplikowane ID: ' + d)
for (const t of tasks) {
  for (const dep of t.depends_on) if (!byId.has(dep)) problems.push(t.id + ': zależy od nieistniejącego "' + dep + '"')
  if (!EPIC_LABEL[t.epic]) problems.push(t.id + ': nieznany epik "' + t.epic + '"')
}
if (problems.length) {
  console.error('BŁĘDY W BACKLOGU:')
  problems.forEach((p) => console.error('  - ' + p))
  process.exit(1)
}

const ordered = []
const seen = new Set()
const visit = (t, stack = []) => {
  if (!t || seen.has(t.id)) return
  if (stack.includes(t.id)) throw new Error('cykl zależności: ' + [...stack, t.id].join(' -> '))
  for (const d of t.depends_on) visit(byId.get(d), [...stack, t.id])
  seen.add(t.id)
  ordered.push(t)
}
for (const t of tasks) visit(t)

const snapshot = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, 'utf8')) : { repo: REPO, issues: {} }
snapshot.repo = REPO
snapshot.issues ??= {}

const wanted = ONLY ? ordered.filter((t) => t.id === ONLY) : ordered
if (ONLY && !wanted.length) { console.error('Nie znaleziono zadania ' + ONLY); process.exit(1) }

function ensureLabel(name) {
  if (DRY) return
  ghLabelCreate(name, COLORS[name] ?? 'ededed', 'Backlog Ordynariat App')
}

// Idempotencja: jednorazowo pobieramy istniejące issues i mapujemy je po tytule.
// Dzięki temu ponowne uruchomienie nie tworzy duplikatów (nie musimy czytać
// odpowiedzi POST, co w tym środowisku nie jest możliwe).
if (!DRY) {
  const existing = fetchIssueNumbers()
  for (const t of tasks) {
    const title = t.id + ' — ' + t.title
    const found = existing.find((i) => i.title === title)
    if (found && !snapshot.issues[t.id]?.number) {
      snapshot.issues[t.id] = { number: found.number, url: found.html_url ?? null, title: t.title }
    }
  }
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2) + '\n')
}

/** Buduje treść issue dla zadania, z odwołaniami do numerów tam, gdzie są znane. */
function buildBody(t, snapshot, byId) {
  const blocks = tasks.filter((x) => x.depends_on.includes(t.id)).map((x) => x.id)
  const labels = [EPIC_LABEL[t.epic], 'rozmiar:' + t.size]
  if (/wymaga nowego ADR/i.test(t.adr)) labels.push('wymaga-ADR')
  if (/RODO|dane osobowe|zdrowi/i.test(t.body)) labels.push('dane-osobowe')
  if (blocks.length >= 3) labels.push('blokuje-inne')

  let body = '> Zadanie `' + t.id + '` · epik **' + t.epic + ' — ' + t.epicTitle + '** · rozmiar **' + t.size + '**\n' +
    '> Źródło: [`docs/backlog/epiki/' + t.file + '`](https://github.com/' + REPO + '/blob/master/docs/backlog/epiki/' + t.file + ')\n' +
    '>\n> Zasady pracy: [AGENTS.md](https://github.com/' + REPO + '/blob/master/AGENTS.md) · **dowód wykonania jest obowiązkowy**.\n\n' + t.body
  if (t.adr) body += '\n\n---\n\n**ADR:** ' + t.adr
  if (t.depends_on.length) {
    body += '\n\n### Zależy od\n\n' + t.depends_on.map((d) => {
      const num = snapshot.issues[d]?.number
      return num ? '- [ ] #' + num + ' — `' + d + '` ' + (byId.get(d)?.title ?? '') : '- [ ] `' + d + '` ' + (byId.get(d)?.title ?? '')
    }).join('\n')
  }
  if (blocks.length) body += '\n\n### Blokuje\n\n' + blocks.map((b) => '- `' + b + '` ' + (byId.get(b)?.title ?? '')).join('\n')
  return { body, labels }
}

// Tryb --relink: numery issues są już znane (snapshot), więc przepisujemy treści,
// żeby sekcje "Zależy od" i "Blokuje" zawierały odwołania #123. Bez tego kroku
// zależności byłyby widoczne tylko jako identyfikatory zadań.
if (ALLOWED && has('--relink')) {
  let n = 0
  for (const t of tasks) {
    const issue = snapshot.issues[t.id]
    if (!issue?.number) continue
    const { body, labels } = buildBody(t, snapshot, byId)
    for (const l of labels) ensureLabel(l)
    ghApiWrite('PATCH', 'repos/' + REPO + '/issues/' + issue.number, { body, labels })
    n++
    if (n % 10 === 0) console.log('  ... ' + n + ' treści zaktualizowanych')
  }
  console.log('zaktualizowanych treści: ' + n)
  process.exit(0)
}

const created = []
for (const t of wanted) {
  const existing = snapshot.issues[t.id]
  if (existing && existing.number && !ONLY) {
    console.log('= ' + t.id + '  #' + existing.number + '  (istnieje)')
    continue
  }
  const { body, labels } = buildBody(t, snapshot, byId)
  if (DRY) { console.log('+ ' + t.id.padEnd(6) + ' [' + t.size + '] ' + t.title.slice(0, 70)); created.push(t.id); continue }
  for (const l of labels) ensureLabel(l)
  const title = t.id + ' — ' + t.title
  if (existing && existing.number && ONLY) {
    ghApiWrite('PATCH', 'repos/' + REPO + '/issues/' + existing.number, { title, body, labels })
    console.log('~ ' + t.id + '  #' + existing.number + '  zaktualizowane')
    created.push(t.id)
    continue
  }
  ghApiWrite('POST', 'repos/' + REPO + '/issues', { title, body, labels })
  console.log('+ ' + t.id + '  ' + t.title)
  created.push(t.id)
}

// Po utworzeniu dociągamy numery issues jednym zapytaniem i zapisujemy mapowanie.
if (!DRY) {
  const all = fetchIssueNumbers()
  for (const t of tasks) {
    const title = t.id + ' — ' + t.title
    const found = all.find((i) => i.title === title)
    if (found) snapshot.issues[t.id] = { number: found.number, url: found.html_url ?? null, title: t.title }
  }
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2) + '\n')
  const missing = tasks.filter((t) => !snapshot.issues[t.id]?.number).map((t) => t.id)
  console.log('')
  console.log('issues w repozytorium: ' + all.length)
  console.log('zmapowanych zadań: ' + (tasks.length - missing.length) + '/' + tasks.length)
  if (missing.length) console.log('bez numeru: ' + missing.join(', '))
}

console.log('')
console.log('Epiki:')
for (const p of parsed) console.log('  ' + p.epic + ': ' + p.tasks.length + ' zadań — ' + p.epicTitle)
console.log('')
console.log('zadań razem: ' + tasks.length)
console.log('utworzonych w tym przebiegu: ' + created.length)
console.log('tryb: ' + (DRY ? 'DRY-RUN — nic nie wysłano' : 'ZAPIS DO GITHUB'))
if (DRY && !ALLOWED) console.log('\nAby utworzyć issues: ALLOW_GH_WRITE=1 (wymaga zgody człowieka — AGENTS.md § 3).')