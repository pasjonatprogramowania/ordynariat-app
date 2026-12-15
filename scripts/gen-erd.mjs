// Generator ERD (Mermaid) z migracji PocketBase (N-04, wariant A z E9).
// Parsowanie tekstowe apps/api/migrations/*.js — zero zależności, tylko node:*.
// Uruchomienie: node scripts/gen-erd.mjs [--check] [--stdout]
//   --check   porównuje blok w dokumencie z wygenerowanym; różnica = kod 1
//   --stdout  wypisuje blok bez zapisu (do testów i podglądu)
// Eksport do testów: parseMigrations(dir), renderErd(model), generate(opts).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const DEFAULT_MIGRATIONS_DIR = join(ROOT, 'apps', 'api', 'migrations')
const DEFAULT_DOCUMENT = join(ROOT, 'docs', 'architecture', 'model-danych.md')

export const ERD_START = '<!-- ERD:START -->'
export const ERD_END = '<!-- ERD:END -->'
export const CHECK_FAIL_MESSAGE = 'model danych i ERD się rozjechały; uruchom node scripts/gen-erd.mjs'

const TYPE_MAP = {
  TextField: 'text',
  NumberField: 'number',
  BoolField: 'bool',
  DateField: 'date',
  EmailField: 'email',
  URLField: 'url',
  EditorField: 'editor',
  FileField: 'file',
  SelectField: 'select',
  JSONField: 'json',
  RelationField: 'relation',
  AutodateField: 'autodate',
}

// Pola zawierające dane osobowe (lista jawna z N-04; reszta = „nie").
export const PERSONAL_FIELDS = new Set(
  [
    'email',
    'phone',
    'first_name',
    'last_name',
    'name',
    'birth_date',
    'pesel',
    'address',
    'health_notes',
    'emergency_contact_name',
    'emergency_contact_phone',
    'notes',
    'last_login_at',
    'user',
    'to',
    'endpoint',
    'p256dh',
    'auth',
    'user_agent',
    'contact_name',
    'contact_phone',
    'contact_email',
    'leader_name',
    'leader_phone',
  ].map((s) => s.toLowerCase()),
)

const SYSTEM_COLLECTIONS = ['_otps', '_superusers']
const SYSTEM_NOTES = {
  _otps: 'kolekcja systemowa: kody OTP',
  _superusers: 'kolekcja systemowa: administratorzy techniczni',
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// Treści wywołań migrate(…) — tylko kod migracji, bez helperów
// najwyższego poziomu (np. definicji withTimestamps, której parametr
// `collection` nie jest zmienną kolekcji).
function migrateBodies(text, file) {
  const bodies = []
  const re = /\bmigrate\s*\(/g
  let m
  while ((m = re.exec(text)) !== null) {
    const openIdx = text.indexOf('(', m.index + 'migrate'.length)
    let depth = 0
    let quote = null
    let i = openIdx
    for (; i < text.length; i += 1) {
      const ch = text[i]
      if (quote) {
        if (ch === '\\') i += 1
        else if (ch === quote) quote = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '(') depth += 1
      else if (ch === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    if (depth !== 0) throw new Error(`gen-erd: ${file}: niezbalansowane migrate(`)
    bodies.push(text.slice(openIdx + 1, i))
  }
  if (bodies.length === 0) throw new Error(`gen-erd: ${file}: brak wywołania migrate(`)
  return bodies
}

// Wyciąga treść między klamrami licząc zagnieżdżenia (pomija stringi).
function extractBraced(text, openIdx) {
  let depth = 0
  let quote = null
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') i += 1
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return text.slice(openIdx + 1, i)
    }
  }
  throw new Error('gen-erd: niezbalansowane klamry w definicji pola')
}

export function isPersonal(fieldName) {
  return PERSONAL_FIELDS.has(fieldName.toLowerCase())
}

export function retentionFor(collection, fieldName) {
  if (!isPersonal(fieldName)) return 'brak danych osobowych'
  switch (collection) {
    // ADR-0085: czystka `end_date` + 14 dni, logi i kolejka e-maili 14 dni.
    case 'participants':
      return '`end_date` + 14 dni (+ przesunięcie `retention_months`)'
    case 'access_logs':
      return '14 dni'
    case 'email_messages':
      return '14 dni'
    case 'push_subscriptions':
      return 'do wycofania subskrypcji, maks. `end_date` + 14 dni'
    default:
      return 'okres pielgrzymki + 14 dni'
  }
}

// Parsuje migracje do modelu { collections: [{ name, system, fields: [{...}] }] }.
// Kolekcje i pola posortowane alfabetycznie (deterministyczność).
// Relacja do nieznanej kolekcji = wyjątek (CLI zamienia go na kod 1).
export function parseMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.js'))
    .sort((a, b) => cmp(a, b))
  const collections = new Map()
  const ensure = (name) => {
    if (!collections.has(name)) collections.set(name, { name, system: false, fields: new Map() })
    return collections.get(name)
  }
  const addField = (collName, field) => {
    ensure(collName).fields.set(field.name, field)
  }

  // Przebieg 1: mapowanie zmienna → nazwy kolekcji, LOKALNE per plik migracji.
  // Ta sama nazwa zmiennej (`tokens`, `checks`, `collection`) może oznaczać
  // inne kolekcje w różnych plikach - mapa globalna nadpisuje wcześniejsze
  // mapowania i przypisuje pola do złej kolekcji (regresja ERD, audyt 2026-11:
  // `content_length` z songs/prayers wylądowało przy security_events).
  const texts = files
    .map((f) => {
      const raw = readFileSync(join(migrationsDir, f), 'utf8')
      const body = migrateBodies(raw, f).join('\n')
      const vars = new Map()

      // Klucze pierwszego poziomu obiektu (do Object.keys(<obj>)).
      const topLevelKeys = (objBody) => {
        const keys = []
        let depth = 0
        let current = ''
        for (let i = 0; i < objBody.length; i++) {
          const ch = objBody[i]
          if (ch === '{' || ch === '[') depth++
          else if (ch === '}' || ch === ']') depth--
          else if (ch === ':' && depth === 0) {
            keys.push(current.trim().replace(/^['"]|['"]$/g, ''))
            current = ''
            let j = i + 1
            let d2 = 0
            while (j < objBody.length) {
              const c2 = objBody[j]
              if (c2 === '{' || c2 === '[') d2++
              else if (c2 === '}' || c2 === ']') d2--
              else if (c2 === ',' && d2 === 0) break
              j++
            }
            i = j
            continue
          } else if (ch === ',' && depth === 0) {
            current = ''
          } else if (ch !== '\n' && ch !== '\r' && ch !== ' ') {
            current += ch
          }
        }
        return keys.filter(Boolean)
      }

      // Wartości, po których iteruje pętla/definicja zmiennej (rozwiązanie
      // statyczne). Null = dynamiczne (np. rule.collection) - nie mapujemy.
      const resolveVar = (varName) => {
        for (const m of body.matchAll(/for\s*\(\s*(?:const|let|var)\s+(\w+)\s+of\s*\[([^\]]*)\]/g)) {
          if (m[1] === varName) {
            const names = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1])
            if (names.length) return names
          }
        }
        for (const m of body.matchAll(/for\s*\(\s*(?:const|let|var)\s+(\w+)\s+of\s*Object\.keys\((\w+)\)/g)) {
          if (m[1] === varName) {
            const objDef = body.match(new RegExp(`(?:const|let|var)\\s+${m[2]}\\s*=\\s*\\{`))
            if (objDef) {
              const inner = extractBraced(body, objDef.index + objDef[0].length - 1)
              const keys = topLevelKeys(inner)
              if (keys.length) return keys
            }
          }
        }
        const arrDef = body.match(new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*\\[([^\\]]*)\\]`))
        if (arrDef) {
          const names = [...arrDef[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1])
          if (names.length) return names
        }
        return null
      }

      for (const m of body.matchAll(/\bnew\s+Collection\s*\(/g)) {
        const before = body.slice(0, m.index)
        const vm = before.match(/(?:const|let|var)\s+(\w+)\s*=\s*$/)
        const nm = body.slice(m.index, m.index + 800).match(/name\s*:\s*['"]([^'"]+)['"]/)
        if (vm && nm) {
          vars.set(vm[1], [nm[1]])
          ensure(nm[1])
        }
      }
      for (const m of body.matchAll(
        /(?:const|let|var)\s+(\w+)\s*=\s*app\.findCollectionByNameOrId\(\s*([^)]+?)\s*\)/g,
      )) {
        const arg = m[2].trim()
        let names = null
        const strMatch = arg.match(/^['"]([^'"]+)['"]$/)
        if (strMatch) {
          names = [strMatch[1]]
        } else {
          names = resolveVar(arg)
        }
        if (names) {
          vars.set(m[1], names)
          for (const n of names) ensure(n)
        }
      }
      return { file: f, text: body, vars }
    })
    .filter((t) => t.text)

  // Przebieg 2: pola i withTimestamps. Używa mapy Z TEGO SAMEGO pliku -
  // nazwa zmiennej z innego pliku migracji jest nieistotna. Zmienna może
  // oznaczać wiele kolekcji (pętla `for (const name of ['songs', ...])`).
  for (const { file, text, vars } of texts) {
    for (const m of text.matchAll(/withTimestamps\(\s*(\w+)\s*\)/g)) {
      const colls = vars.get(m[1])
      if (!colls) throw new Error(`gen-erd: ${file}: withTimestamps(${m[1]}) — nieznana zmienna`)
      for (const coll of colls) {
        addField(coll, { name: 'created', type: 'autodate', required: false })
        addField(coll, { name: 'updated', type: 'autodate', required: false })
      }
    }
    const re = /(\w+)\.fields\.add\(\s*new\s+(\w+)\s*\(/g
    let m
    while ((m = re.exec(text)) !== null) {
      const colls = vars.get(m[1])
      if (!colls) throw new Error(`gen-erd: ${file}: ${m[1]}.fields.add — nieznana zmienna`)
      const braceIdx = text.indexOf('{', m.index + m[0].length - 1)
      if (braceIdx === -1) throw new Error(`gen-erd: ${file}: pole bez ciała {…}`)
      const inner = extractBraced(text, braceIdx)
      const type = TYPE_MAP[m[2]]
      if (!type) throw new Error(`gen-erd: ${file}: nieznany typ pola ${m[2]}`)
      const nameMatch = inner.match(/name\s*:\s*['"]([^'"]+)['"]/)
      if (!nameMatch) throw new Error(`gen-erd: ${file}: pole ${m[2]} bez nazwy`)
      const field = { name: nameMatch[1], type, required: /required\s*:\s*true/.test(inner) }
      const cid = inner.match(/collectionId\s*:\s*(\w+)\.id/)
      if (cid) {
        const targets = vars.get(cid[1])
        if (!targets) {
          throw new Error(
            `gen-erd: ${file}: pole ${field.name} wskazuje nieznaną kolekcję (zmienna ${cid[1]})`,
          )
        }
        if (targets.length > 1) {
          throw new Error(`gen-erd: ${file}: pole ${field.name} — zmienna ${cid[1]} mapuje do wielu kolekcji`)
        }
        field.relationTo = targets[0]
        const ms = inner.match(/maxSelect\s*:\s*(\d+)/)
        field.multi = ms ? Number(ms[1]) > 1 : false
      }
      for (const coll of colls) addField(coll, field)
    }

    // Usunięcia działają tylko w sekcji up (treść przed drugim `(app) =>`);
    // `down` odtwarza schemat przy rollbacku i nie zmienia stanu docelowego.
    const arrows = [...text.matchAll(/\(app\)\s*=>/g)]
    const up = arrows.length > 1 ? text.slice(0, arrows[1].index) : text
    for (const d of up.matchAll(/app\.delete\(\s*(\w+)\s*\)/g)) {
      for (const coll of vars.get(d[1]) || []) collections.delete(coll)
    }
    for (const r of up.matchAll(/(\w+)\.fields\.removeByName\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      for (const coll of vars.get(r[1]) || []) collections.get(coll)?.fields.delete(r[2])
    }
  }

  for (const name of SYSTEM_COLLECTIONS) {
    ensure(name).system = true
  }

  return {
    collections: [...collections.values()]
      .sort((a, b) => cmp(a.name, b.name))
      .map((c) => ({
        name: c.name,
        system: c.system,
        fields: [...c.fields.values()].sort((a, b) => cmp(a.name, b.name)),
      })),
  }
}

function currentCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'local'
  }
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

function entityBlock(coll) {
  const lines = [`    ${coll.name} {`]
  if (coll.system) {
    lines.push(`        string _system "${SYSTEM_NOTES[coll.name] ?? 'kolekcja systemowa PocketBase'}"`)
  }
  for (const f of coll.fields) {
    const comment = f.relationTo ? ` "-> ${f.relationTo}"` : f.required ? ' "wymagane"' : ''
    lines.push(`        ${f.type} ${f.name}${comment}`)
  }
  lines.push('    }')
  return lines.join('\n')
}

function relationLines(model) {
  const out = []
  for (const coll of model.collections) {
    for (const f of coll.fields) {
      if (!f.relationTo) continue
      const op = f.multi ? '}o--o{' : '||--o{'
      out.push(`    ${f.relationTo} ${op} ${coll.name} : ${f.name}`)
    }
  }
  return out.sort((a, b) => cmp(a, b))
}

// Renderuje treść bloku między ERD:START a ERD:END (bez samych znaczników).
export function renderErd(model, { commit = 'local', date = '1970-01-01' } = {}) {
  const entityPart = model.collections.map(entityBlock).join('\n')
  const relPart = relationLines(model).join('\n')
  const rows = []
  for (const coll of model.collections) {
    for (const f of coll.fields) {
      const personal = isPersonal(f.name) ? 'tak' : 'nie'
      rows.push(`| ${coll.name}.${f.name} | ${f.type} | ${personal} | ${retentionFor(coll.name, f.name)} |`)
    }
  }
  return [
    `<!-- WYGENEROWANO z migracji ${commit} ${date} — nie edytuj ręcznie; uruchom: node scripts/gen-erd.mjs -->`,
    '',
    '```mermaid',
    'erDiagram',
    entityPart,
    relPart,
    '```',
    '',
    '### Tabela: pole → dane osobowe → retencja',
    '',
    'Kolekcje systemowe `_otps` i `_superusers` nie mają pól domenowych (kody OTP trzyma `_otps`, patrz § 3.13.1).',
    '',
    '| Pole | Typ | Dane osobowe | Retencja |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '**Legenda:**',
    '',
    '- `||--o{` — jeden-do-wielu: rekord po prawej należy do jednego rekordu po lewej (np. wiele `participants` do jednej `pilgrimages`).',
    '- `}o--o{` — wiele-do-wielu: pole-relacja z `maxSelect > 1` (np. `events.groups`).',
    '- Etykieta przy relacji to nazwa pola-relacji w kolekcji po prawej.',
    '- `(systemowa)` — kolekcja wbudowana PocketBase (`_otps`, `_superusers`), nie pochodzi z migracji.',
    '- Kolumna „Dane osobowe" wynika ze stałej `PERSONAL_FIELDS` w `scripts/gen-erd.mjs`; „Retencja" — z mapy retencji w tym samym skrypcie.',
  ].join('\n')
}

const normalize = (block) =>
  block
    .split('\n')
    .filter((l) => !l.startsWith('<!-- WYGENEROWANO'))
    .join('\n')
    .trim()

export function generate({
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  documentFile = DEFAULT_DOCUMENT,
  check = false,
  stdout = false,
} = {}) {
  let model
  try {
    model = parseMigrations(migrationsDir)
  } catch (e) {
    return { code: 1, message: e.message }
  }
  const fieldCount = model.collections.reduce((n, c) => n + c.fields.length, 0)
  const relationCount = model.collections.reduce((n, c) => n + c.fields.filter((f) => f.relationTo).length, 0)
  const stats = {
    collections: model.collections.length,
    fields: fieldCount,
    relations: relationCount,
  }
  const block = renderErd(model, { commit: currentCommit(), date: today() })

  if (stdout) {
    console.log(`${ERD_START}\n${block}\n${ERD_END}`)
    return { code: 0, ...stats, block }
  }

  const doc = readFileSync(documentFile, 'utf8')
  const startIdx = doc.indexOf(ERD_START)
  const endIdx = doc.indexOf(ERD_END)
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { code: 1, message: `gen-erd: brak znaczników ${ERD_START}/${ERD_END} w ${documentFile}` }
  }
  const current = doc.slice(startIdx + ERD_START.length, endIdx)

  if (check) {
    if (normalize(current) === normalize(block)) {
      return { code: 0, message: 'ERD zgodny z migracjami.', ...stats }
    }
    return { code: 1, message: CHECK_FAIL_MESSAGE, ...stats }
  }

  const next = `${doc.slice(0, startIdx + ERD_START.length)}\n${block}\n${doc.slice(endIdx)}`
  writeFileSync(documentFile, next)
  return { code: 0, message: `ERD zapisano w ${documentFile}`, ...stats, block }
}

function parseArgs(argv) {
  const opts = {}
  for (const a of argv) {
    if (a === '--check') opts.check = true
    else if (a === '--stdout') opts.stdout = true
    else if (a.startsWith('--migrationsDir=')) opts.migrationsDir = resolve(a.slice(17))
    else if (a.startsWith('--document=')) opts.documentFile = resolve(a.slice(11))
  }
  return opts
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url)
if (isCli) {
  const result = generate(parseArgs(process.argv.slice(2)))
  if (result.message && !parseArgs(process.argv.slice(2)).stdout) {
    const out = result.code === 0 ? console.log : console.error
    out(result.message)
  }
  if (
    result.code === 0 &&
    result.collections !== undefined &&
    !result.message?.startsWith('ERD zapisano') &&
    !parseArgs(process.argv.slice(2)).stdout
  ) {
    console.log(`kolekcje: ${result.collections}, pola: ${result.fields}, relacje: ${result.relations}`)
  }
  process.exitCode = result.code
}
