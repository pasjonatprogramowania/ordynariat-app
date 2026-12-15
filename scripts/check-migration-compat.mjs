// Heurystyczna kontrola kompatybilności wstecz migracji (D-14, używana też w D-11).
// Uruchomienie: node scripts/check-migration-compat.mjs [--base <ref>]
// Kod wyjścia: 1 przy naruszeniu, 0 przy braku. Zero zależności (tylko stdlib Node).
//
// Analizuje pliki apps/api/migrations/*.js w kolejności nazw. Dla każdej kolekcji
// (new Collection({ name }) oraz findCollectionByNameOrId('...')) zbiera pola
// dodane przez `new XField({ name })`. Wykrywa: usunięcie pola, usunięcie kolekcji
// (app.delete w sekcji up) oraz zmianę typu pola między migracjami.
//
// Uwaga: pliki używają `const RULES = {...}` i pętli po kolekcjach — nie parsujemy
// JS-a pełnym parserem, celujemy w deklaracje `new Collection` i `new *Field`.
// Analizujemy wyłącznie sekcję `up` (treść przed drugim `(app) =>`), żeby funkcje
// `down` (removeByName, app.delete przy rollbacku) nie dawały fałszywych alarmów.
// Migracje modyfikujące tylko reguły (RULES) nie redefiniują kolekcji, więc nie są
// traktowane jako usunięcie pól.
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_REL = join('apps', 'api', 'migrations')
const MIGRATIONS_DIR = join(ROOT, MIGRATIONS_REL)
const EXCEPTIONS_FILE = join(ROOT, 'scripts', 'migration-compat-exceptions.json')

// Treść sekcji `up`: wszystko przed drugim wystąpieniem `(app) =>`
// (pierwsze to up, drugie to down w migrate(up, down)).
function upSection(content) {
  const re = /\(app\)\s*=>/g
  let second = -1
  let m
  let count = 0
  while ((m = re.exec(content)) !== null) {
    count += 1
    if (count === 2) {
      second = m.index
      break
    }
  }
  return second === -1 ? content : content.slice(0, second)
}

// Parsuje sekcję up jednego pliku: zmienne -> kolekcje, dodane pola z typami,
// jawne usunięcia pól i usunięcia kolekcji.
function parseUp(content) {
  const up = upSection(content)
  const varToCollection = new Map()
  const created = new Map() // kolekcja -> Map(pole -> typ) z new Collection w tym pliku
  const added = new Map() // kolekcja -> Map(pole -> typ) ze wszystkich fields.add w tym pliku
  const removedFields = [] // { collection, field }
  const deletedCollections = []

  const newColRe =
    /(?:const|let|var)\s+(\w+)\s*=\s*new\s+Collection\s*\(\s*\{[^}]*?name\s*:\s*['"]([^'"]+)['"]/g
  let m
  while ((m = newColRe.exec(up)) !== null) {
    varToCollection.set(m[1], m[2])
    if (!created.has(m[2])) created.set(m[2], new Map())
  }
  const findRe = /(?:const|let|var)\s+(\w+)\s*=\s*\w+\.findCollectionByNameOrId\(\s*['"]([^'"]+)['"]\s*\)/g
  while ((m = findRe.exec(up)) !== null) {
    if (!varToCollection.has(m[1])) varToCollection.set(m[1], m[2])
  }

  const addRe = /(\w+)\.fields\.add\(\s*new\s+(\w+)\s*\(\s*\{[^}]*?name\s*:\s*['"]([^'"]+)['"]/g
  while ((m = addRe.exec(up)) !== null) {
    const collection = varToCollection.get(m[1])
    if (!collection) continue // nieznana zmienna — pomijamy, żeby nie zgłaszać fałszywego alarmu
    if (!added.has(collection)) added.set(collection, new Map())
    added.get(collection).set(m[3], m[2])
    if (created.has(collection)) created.get(collection).set(m[3], m[2])
  }

  // withTimestamps(zmienna) dokłada created/updated — bez tego pola wyglądałyby
  // na usunięte przy porównaniu z migracją tworzącą kolekcję.
  const tsRe = /withTimestamps\(\s*(\w+)\s*\)/g
  while ((m = tsRe.exec(up)) !== null) {
    const collection = varToCollection.get(m[1])
    if (!collection) continue
    for (const name of ['created', 'updated']) {
      if (!added.has(collection)) added.set(collection, new Map())
      if (!added.get(collection).has(name)) added.get(collection).set(name, 'AutodateField')
      if (created.has(collection) && !created.get(collection).has(name)) {
        created.get(collection).set(name, 'AutodateField')
      }
    }
  }

  // Tylko wywołania na zmiennej, która jest znaną kolekcją. Wywołania
  // w helperach (np. `collection.fields.removeByName` w funkcji używanej
  // przez `down`) nie mają mapowania i nie dotyczą sekcji up - pomijamy je,
  // żeby nie zgłaszać fałszywego „usunięcia pola”.
  const removeRe = /(\w+)\.fields\.removeByName\(\s*['"]([^'"]+)['"]\s*\)/g
  while ((m = removeRe.exec(up)) !== null) {
    const collection = varToCollection.get(m[1])
    if (!collection) continue
    removedFields.push({ collection, field: m[2] })
  }

  const deleteRe = /app\.delete\(\s*(\w+)\s*\)/g
  while ((m = deleteRe.exec(up)) !== null) {
    const collection = varToCollection.get(m[1])
    if (!collection) continue
    deletedCollections.push(collection)
  }

  return { created, added, removedFields, deletedCollections }
}

// Czysta funkcja (bez I/O) do testów.
// files: [{ name: '<plik>.js', content: '<źródło>' }] — analizowane w kolejności nazw.
// Zwraca listę naruszeń: [{ file, collection, field, kind, message }].
export function analyzeMigrations(files) {
  const ordered = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const known = new Map() // kolekcja -> Map(pole -> { type, file })
  const violations = []

  for (const file of ordered) {
    const { created, added, removedFields, deletedCollections } = parseUp(file.content)

    for (const name of deletedCollections) {
      violations.push({
        file: file.name,
        collection: name,
        field: null,
        kind: 'collection-removed',
        message: `${file.name}: kolekcja '${name}' jest usuwana (app.delete w sekcji up)`,
      })
      known.delete(name)
    }

    for (const { collection, field } of removedFields) {
      violations.push({
        file: file.name,
        collection,
        field,
        kind: 'field-removed',
        message: `${file.name}: pole '${collection}.${field}' jest usuwane (removeByName w sekcji up)`,
      })
      known.get(collection)?.delete(field)
    }

    // Ponowna definicja kolekcji przez new Collection bez pola znanego
    // z wcześniejszej migracji = usunięcie pola.
    for (const [collection, fields] of created) {
      const prev = known.get(collection)
      if (!prev) continue
      for (const [field, info] of prev) {
        if (!fields.has(field)) {
          violations.push({
            file: file.name,
            collection,
            field,
            kind: 'field-removed',
            message: `${file.name}: kolekcja '${collection}' redefiniowana bez pola '${field}' (dodane w ${info.file})`,
          })
        }
      }
    }

    // Zmiana typu pola między migracjami.
    for (const [collection, fields] of added) {
      if (!known.has(collection)) known.set(collection, new Map())
      const prev = known.get(collection)
      for (const [field, type] of fields) {
        const old = prev.get(field)
        if (old && old.type !== type) {
          violations.push({
            file: file.name,
            collection,
            field,
            kind: 'field-type-changed',
            message: `${file.name}: pole '${collection}.${field}' zmienia typ z ${old.type} (${old.file}) na ${type}`,
          })
        } else if (!old) {
          prev.set(field, { type, file: file.name })
        }
      }
    }
  }

  return violations
}

const ALLOWED_KINDS = ['collection-removed', 'field-removed', 'field-type-changed']
const ADR_RE = /^ADR-\d{4}$/

function validateException(entry, index) {
  const where = `wyjątek #${index}`
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`${where}: wpis musi być obiektem`)
  }
  if (typeof entry.file !== 'string' || !entry.file.endsWith('.js')) {
    throw new Error(`${where}: 'file' musi być nazwą pliku .js`)
  }
  if (typeof entry.adr !== 'string' || !ADR_RE.test(entry.adr)) {
    throw new Error(`${where}: 'adr' musi mieć format ADR-NNNN`)
  }
  if (!Number.isInteger(entry.issue) || entry.issue <= 0) {
    throw new Error(`${where}: 'issue' musi być dodatnią liczbą całkowitą`)
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
    throw new Error(`${where}: 'reason' nie może być pusty`)
  }
  if (!ALLOWED_KINDS.includes(entry.kind)) {
    throw new Error(`${where}: 'kind' spoza dozwolonej listy (${ALLOWED_KINDS.join(', ')})`)
  }
}

// Czysta funkcja (bez I/O) do testów.
// Zwraca { remaining, accepted }; accepted zawiera dopasowane naruszenia z adr.
export function applyExceptions(violations, exceptions) {
  if (!Array.isArray(exceptions)) {
    throw new Error('rejestr wyjątków musi być tablicą')
  }
  exceptions.forEach(validateException)
  const remaining = []
  const accepted = []
  for (const v of violations) {
    const match = exceptions.find(
      (e) => e.file === v.file && e.collection === v.collection && e.field === v.field && e.kind === v.kind,
    )
    if (match) accepted.push({ ...v, adr: match.adr })
    else remaining.push(v)
  }
  return { remaining, accepted }
}

function loadExceptions() {
  try {
    return JSON.parse(readFileSync(EXCEPTIONS_FILE, 'utf8'))
  } catch (err) {
    if (err && err.code === 'ENOENT') return []
    throw err
  }
}

function loadFromWorkdir() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((name) => ({ name, content: readFileSync(join(MIGRATIONS_DIR, name), 'utf8') }))
}

// Wczytanie migracji z rewizji gita (bez shella — execFileSync z argv).
// Zwraca null, gdy ref nie istnieje (np. tag obrazu `sha-*` nie jest tagiem
// gita) — rollback nie może się wtedy wywrócić na `git ls-tree`.
function tryLoadFromRef(ref) {
  try {
    return loadFromRef(ref)
  } catch {
    return null
  }
}

function loadFromRef(ref) {
  const tree = execFileSync('git', ['ls-tree', '-r', '--name-only', ref, '--', 'apps/api/migrations'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  const names = tree
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('.js'))
    .map((l) => basename(l))
    .sort()
  return names.map((name) => ({
    name,
    content: execFileSync('git', ['show', `${ref}:apps/api/migrations/${name}`], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    }),
  }))
}
// CLI wykonuje się tylko przy bezpośrednim uruchomieniu — import samego
// analyzeMigrations w testach nie czyta katalogu ani nie kończy procesu.
const IS_MAIN = process.argv[1] === fileURLToPath(import.meta.url)
if (IS_MAIN) {
  // `--from` jest aliasem `--base` (kontrakt rollback.sh z D-11).
  const baseFlag =
    process.argv.indexOf('--base') !== -1 ? process.argv.indexOf('--base') : process.argv.indexOf('--from')
  // `--to` jest przyjmowane dla zgodności z kontraktem rollback.sh, ale
  // analiza jest konserwatywna: sprawdzamy historię od wskazanego refu
  // (albo bieżący katalog), więc wykrywa każde usunięcie pola, nie tylko
  // różnicę między dwiema wersjami.
  let files
  if (baseFlag !== -1 && process.argv[baseFlag + 1]) {
    files = tryLoadFromRef(process.argv[baseFlag + 1])
    if (!files) {
      console.error(
        `OSTRZEŻENIE: '${process.argv[baseFlag + 1]}' nie jest refem gita — analizuję bieżący katalog migracji.`,
      )
      files = loadFromWorkdir()
    }
  } else {
    files = loadFromWorkdir()
  }

  const violations = analyzeMigrations(files)
  let result
  try {
    result = applyExceptions(violations, loadExceptions())
  } catch (err) {
    console.error(`BŁĄD rejestru wyjątków: ${err.message}`)
    process.exit(1)
  }
  const { remaining, accepted } = result
  for (const a of accepted) console.log(`[wyjątek ${a.adr}] ${a.message}`)
  if (remaining.length > 0) {
    for (const v of remaining) console.error(`[naruszenie] ${v.message}`)
    console.error(`Wynik: ${remaining.length} naruszeń kompatybilności wstecz.`)
    process.exit(1)
  } else {
    const suffix = accepted.length > 0 ? ` — zaakceptowane wyjątki: ${accepted.length}` : ''
    console.log(`OK: brak naruszeń kompatybilności (${files.length} plików migracji).${suffix}`)
  }
}
