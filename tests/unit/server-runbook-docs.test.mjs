// Runbook serwera produkcyjnego (#714): polecenia i procedury w dokumentach
// mają pasować do docker-compose.yml. Nazwy wymaganych zmiennych są czytane
// z compose (${NAZWA:?...}), nie wpisane na sztywno.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..', '..')

// Dokumenty z poleceniami dla serwera i środowiska lokalnego. README.md
// i CONTRIBUTING.md też opisują .env i start stacku, więc ich polecenia muszą
// być spójne z compose (np. PB_ADMIN_PASSWORD zostaje w .env).
const PRODUCTION_DOCS = [
  'docs/architecture/operacje.md',
  'docs/architecture/sekrety.md',
  'docs/architecture/incydenty.md',
  'infra/caddy/README.md',
  'infra/docker/README.md',
  'README.md',
  'CONTRIBUTING.md',
]

const REQUIRED_VARS = [
  ...new Set(
    [
      ...readFileSync(join(ROOT, 'infra/docker/docker-compose.yml'), 'utf8').matchAll(
        /\$\{([A-Z][A-Z0-9_]*):\?/g,
      ),
    ].map((match) => match[1]),
  ),
].sort()

// Wiersze dokumentu o numeracji z pliku. Polecenie złamane backslashem
// trafia w całości do pierwszego ze swoich wierszy, a reszta zostaje pusta.
function linesOf(rel) {
  const physical = readFileSync(join(ROOT, rel), 'utf8').split('\n')
  const logical = physical.map(() => '')
  let start = -1
  let buffer = ''
  for (const [index, raw] of physical.entries()) {
    if (start === -1) start = index
    const continued = /\\[ \t]*$/.test(raw)
    buffer += continued ? `${raw.replace(/\\[ \t]*$/, '')} ` : raw
    if (!continued) {
      logical[start] = buffer
      buffer = ''
      start = -1
    }
  }
  return logical
}

function textOf(rel) {
  return linesOf(rel).join('\n')
}

// Akapit to ciąg wierszy prozy. Tabela, punkt listy i wiersz bloku kodu
// to osobny blok, żeby akapity z różnych punktów się nie mieszały.
// Wcięta kontynuacja należy do swojego punktu listy (albo akapitu): drugi
// wiersz punktu to ta sama myśl, więc zakaz usunięcia z .env w kontynuacji
// musi być widziany razem z nazwą zmiennej z pierwszego wiersza.
function blocksOf(rel) {
  const blocks = []
  let fence = false
  let prose = null
  let listItem = null
  const close = () => {
    if (prose) blocks.push(prose)
    prose = null
  }
  linesOf(rel).forEach((raw, index) => {
    const line = index + 1
    if (/^\s*```/.test(raw)) {
      close()
      listItem = null
      fence = !fence
    } else if (fence) {
      blocks.push({ line, text: raw })
    } else if (raw.trim() === '') {
      close()
      listItem = null
    } else if (/^\s*(\||[-*+]\s|\d+[.)]\s)/.test(raw)) {
      close()
      const block = { line, text: raw }
      blocks.push(block)
      listItem = /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(raw) ? block : null
    } else if (prose) {
      prose.text += ` ${raw.trim()}`
    } else if (listItem && /^\s+\S/.test(raw)) {
      listItem.text += ` ${raw.trim()}`
    } else {
      listItem = null
      prose = { line, text: raw.trim() }
    }
  })
  close()
  return blocks
}

// Czasowniki usunięcia (PL i EN); „usun…” obejmuje też formy bez polskich znaków.
const REMOVE_RE =
  /(?<!\p{L})(?:usu[nń]\p{L}*|usuw\p{L}*|skasuj\p{L}*|wykasuj\p{L}*|wyrzu[ćc]\p{L}*|wyjmij\p{L}*|wykre[sś]l\p{L}*|wyczy[sś]\p{L}*|remove\p{L}*|delete\p{L}*|unset\p{L}*)/giu
const NEGATION = new Set(['nie', 'nigdy', 'never', 'not'])

// Przeczenie liczy się tylko bezpośrednio przed czasownikiem („nie usuwaj”).
// „nie” gdzieś wcześniej w zdaniu nie chroni czasownika („nie commituj ... usuń”).
function negatedBefore(prefix) {
  const words = prefix.trim().split(/\s+/)
  const last = (words.at(-1) ?? '').toLowerCase().replace(/[^\p{L}]/gu, '')
  return NEGATION.has(last)
}

function removalViolations(rel) {
  const hits = []
  for (const block of blocksOf(rel)) {
    for (const name of REQUIRED_VARS) {
      if (!new RegExp(`(?<!\\w)${name}(?!\\w)`).test(block.text)) continue
      for (const match of block.text.matchAll(REMOVE_RE)) {
        if (!negatedBefore(block.text.slice(0, match.index))) {
          hits.push(`${rel}:${block.line}: ${name} obok czasownika "${match[0]}"`)
        }
      }
    }
  }
  return hits
}

function matchingLines(rel, pattern) {
  return linesOf(rel).flatMap((text, index) =>
    pattern.test(text) ? [`${rel}:${index + 1}: ${text.trim()}`] : [],
  )
}

// Także z adresem bindowania przed portem: -L 127.0.0.1:8090:127.0.0.1:8090.
const SSH_TUNNEL_TO_LOOPBACK = /\bssh\b.*?-L\s+(?:[^\s:]+:)?\d+:(?:127\.0\.0\.1|localhost):8090\b/
const HOST_CALL_TO_DEV_PORT = /(?:\bcurl\b|\bPB_URL=)[^\n]*?127\.0\.0\.1:(?:8080|8090)\b/
const RESTORE_TO_HOST_DIR = /\brestore\.sh\b.*?--dest[=\s]+["']?[^\s"']+/

// --dest wskazuje katalog hosta: dopuszczalne tylko z oznaczeniem próby lokalnej
// (w tym samym bloku kodu albo w 4 wierszach przed poleceniem). Produkcja
// i staging odtwarzają do wolumenu (--volume).
function restoreToHostDirViolations(rel) {
  const lines = linesOf(rel)
  return lines.flatMap((text, index) => {
    if (!RESTORE_TO_HOST_DIR.test(text)) return []
    const context = lines.slice(Math.max(0, index - 4), index + 1).join('\n')
    return /lokal|local/i.test(context)
      ? []
      : [`${rel}:${index + 1}: restore.sh --dest bez oznaczenia jako próba lokalna`]
  })
}

// Wiersze wewnątrz bloków kodu (bez ogrodzeń ```), z numerem wiersza.
function codeLinesOf(text) {
  const lines = []
  let fence = false
  text.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      fence = !fence
    } else if (fence) {
      lines.push({ line: index + 1, text: line })
    }
  })
  return lines
}

// Całe bloki kodu (treść między ogrodzeniami) z numerem pierwszego wiersza.
function codeBlocksOf(text) {
  const blocks = []
  let current = null
  text.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      if (current) {
        current = null
      } else {
        current = { line: index + 1, lines: [] }
        blocks.push(current)
      }
    } else if (current) {
      current.lines.push(line)
    }
  })
  return blocks.map((block) => ({ line: block.line, text: block.lines.join('\n') }))
}

// Czy wzorzec występuje w wierszu prozy, poza blokiem kodu.
function outsideFence(text, pattern) {
  let fence = false
  return text.split('\n').some((line) => {
    if (/^\s*```/.test(line)) {
      fence = !fence
      return false
    }
    return !fence && pattern.test(line)
  })
}

const RELATIVE_ENV_FILE = /--env-file\s+\.\.\/\.\.\/\.env/
const COMPOSE_FILE_IN_INFRA = /-f\s+infra\/docker\//

// --env-file ../../.env liczy się od katalogu pliku compose, więc z -f infra/docker
// działa tylko z niektórych katalogów. Z katalogu repozytorium: --env-file .env.
function relativeEnvFileViolations(rel) {
  return linesOf(rel).flatMap((text, index) =>
    RELATIVE_ENV_FILE.test(text) && COMPOSE_FILE_IN_INFRA.test(text)
      ? [`${rel}:${index + 1}: ${text.trim()}`]
      : [],
  )
}

function sectionOf(rel, heading) {
  const text = textOf(rel)
  const start = text.indexOf(heading)
  assert.notEqual(start, -1, `${rel}: brak sekcji „${heading}”`)
  const end = text.indexOf('\n### ', start + heading.length)
  return text.slice(start, end === -1 ? undefined : end)
}

test('lista wymaganych zmiennych pochodzi z docker-compose.yml', () => {
  assert.ok(REQUIRED_VARS.length > 0, 'compose nie zawiera ${NAZWA:?...}')
})

test('dokumenty produkcyjne nie każą usuwać z .env zmiennych wymaganych przez compose', () => {
  assert.deepEqual(PRODUCTION_DOCS.flatMap(removalViolations), [])
})

test('tunel SSH do panelu nie celuje w 127.0.0.1:8090, bo ten port nie jest opublikowany', () => {
  assert.deepEqual(
    PRODUCTION_DOCS.flatMap((doc) => matchingLines(doc, SSH_TUNNEL_TO_LOOPBACK)),
    [],
  )
})

test('polecenia z hosta nie odpytują portów deweloperskich 8080 i 8090 na 127.0.0.1', () => {
  assert.deepEqual(
    PRODUCTION_DOCS.flatMap((doc) => matchingLines(doc, HOST_CALL_TO_DEV_PORT)),
    [],
  )
})

test('kontrola API od środka kontenera (exec api) zamiast portu 8090 na hoście', () => {
  assert.match(
    textOf('docs/architecture/operacje.md'),
    /exec -T api wget -qO- http:\/\/127\.0\.0\.1:8090\/api\/health/,
  )
})

test('odtworzenie na produkcji idzie do wolumenu, --dest tylko jako próba lokalna', () => {
  assert.deepEqual(PRODUCTION_DOCS.flatMap(restoreToHostDirViolations), [])
})

test('polecenia compose z -f infra/docker/ używają --env-file .env, nie ../../.env', () => {
  assert.deepEqual(PRODUCTION_DOCS.flatMap(relativeEnvFileViolations), [])
})

test('odtworzenie w operacje.md § 4.3 używa wolumenu pb_data z --force i ostrzega o nadpisaniu', () => {
  const section = sectionOf('docs/architecture/operacje.md', '### 4.3 ')
  const hasVolumeCommand = section
    .split('\n')
    .some((line) => /restore\.sh/.test(line) && /--volume pb_data\b/.test(line) && /--force\b/.test(line))
  assert.ok(hasVolumeCommand, 'brak polecenia restore.sh --volume pb_data --force')
  assert.match(section, /nadpisuj/i)
})

test('§ 4.3 ostrzega o nadpisaniu danych poza blokiem kodu', () => {
  const section = sectionOf('docs/architecture/operacje.md', '### 4.3 ')
  assert.ok(outsideFence(section, /nadpisuj/i), 'ostrzeżenie o nadpisaniu jest tylko w bloku kodu')
})

test('§ 4.3: kroki down -> kopia wolumenu -> restore -> up w tej kolejności', () => {
  const code = codeLinesOf(sectionOf('docs/architecture/operacje.md', '### 4.3 '))
  const steps = [
    ['down', /\bdown\b/],
    ['kopia wolumenu', /docker volume create|docker run[^\n]*-v pb_data:\/from/],
    ['restore', /restore\.sh/],
    ['up', /up -d/],
  ]
  const positions = steps.map(([name, pattern]) => {
    const index = code.findIndex((line) => pattern.test(line.text))
    assert.notEqual(index, -1, `brak kroku: ${name}`)
    return index
  })
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
    'kroki poza kolejnością',
  )
})

test('§ 4.3 wymienia PB_ENCRYPTION_KEY z dnia backupu', () => {
  assert.match(sectionOf('docs/architecture/operacje.md', '### 4.3 '), /PB_ENCRYPTION_KEY/)
})

test('tunel jest opisany w operacje.md § 8, a sekrety.md i infra/caddy/README.md tylko linkują', () => {
  assert.match(textOf('docs/architecture/operacje.md'), /^## 8\. Dostęp awaryjny do bazy$/m)
  for (const doc of ['docs/architecture/sekrety.md', 'infra/caddy/README.md']) {
    assert.match(textOf(doc), /operacje\.md#8-/, doc)
  }
})

// Kolejność zdarzeń w bloku: każdy znacznik musi wystąpić po poprzednim.
function assertInOrder(text, markers, label) {
  let previous = -1
  for (const marker of markers) {
    const at = text.indexOf(marker)
    assert.notEqual(at, -1, `${label}: brak „${marker}”`)
    assert.ok(at > previous, `${label}: „${marker}” jest poza kolejnością`)
    previous = at
  }
}

// Fragment od pierwszego wystąpienia `start` do `end` (bez `end`).
function sectionBetween(text, start, end) {
  const from = text.indexOf(start)
  assert.notEqual(from, -1, `brak fragmentu „${start}”`)
  const to = end === undefined ? -1 : text.indexOf(end, from + start.length)
  return text.slice(from, to === -1 ? undefined : to)
}

const OPERACJE = 'docs/architecture/operacje.md'
const SEKCJA_43 = () => sectionOf(OPERACJE, '### 4.3 ')
const BLOK_KOPII = () => codeBlocksOf(SEKCJA_43()).find((block) => block.text.includes('KOPIA='))
const BLOK_POWROTU = () =>
  codeBlocksOf(SEKCJA_43()).find((block) => block.text.includes('docker volume inspect'))

const FILE_COUNT_CHECK = '[ "$(find /from -type f | wc -l)" = "$(find /to -type f | wc -l)" ]'
const BYTE_COUNT_CHECK =
  '[ "$(find /from -type f -exec cat {} + | wc -c)" = "$(find /to -type f -exec cat {} + | wc -c)" ]'
const LIVE_CHECK = 'docker ps -q --filter volume=pb_data'
const LIVE_REFUSAL = 'BŁĄD: kontener nadal używa pb_data, najpierw zatrzymaj stack'

// Kod poza ciałem sh -c '...': tam nie wolno pisać exit, bo w sesji roota zamknąłby shell.
function outsideShC(text) {
  return text.replace(/sh -c '[^']*'/g, "sh -c ''")
}

// Blok zajętości: docker ps musi działać, a niepusty wynik zatrzymuje blok przed kopiowaniem.
function assertLiveGuard(block, before, label) {
  assertInOrder(block.text, [LIVE_CHECK, LIVE_REFUSAL, before], label)
  assert.match(
    block.text,
    /if ! \w+=\$\(docker ps -q --filter volume=pb_data\); then/,
    `${label}: brak sprawdzenia, że docker ps działa`,
  )
  assert.match(block.text, /BŁĄD: docker ps nie działa/, `${label}: brak komunikatu o awarii docker ps`)
  assert.match(
    block.text,
    /elif \[ -n "\$RUNNING" \]; then\n\s*echo "BŁĄD: kontener nadal używa pb_data, najpierw zatrzymaj stack"/,
    `${label}: niepusty wynik docker ps nie zatrzymuje bloku`,
  )
  assert.doesNotMatch(outsideShC(block.text), /\bexit\b/, `${label}: exit poza sh -c`)
}

// Każde sprawdzenie „|| {” kończy się exit 1, inaczej błąd nie zatrzyma kopiowania.
function assertChecksExit(block, label) {
  const checks = block.text.split('\n').filter((line) => line.includes('|| {'))
  assert.ok(checks.length >= 4, `${label}: za mało sprawdzeń`)
  for (const line of checks) {
    assert.match(line, /; exit 1; \}$/, `${label}: sprawdzenie bez exit 1: ${line.trim()}`)
  }
}

test('§ 4.3 krok 2: nazwa kopii z datą i godziną, bez stałej daty w nazwie wolumenu', () => {
  const block = BLOK_KOPII()
  assert.ok(block, 'brak bloku z KOPIA=')
  assert.match(block.text, /KOPIA="pb_data_przed_\$\(date \+%Y%m%d_%H%M\)"/)
  assert.match(block.text, /echo "\$KOPIA"/)
  assert.doesNotMatch(SEKCJA_43(), /\d{4}-\d{2}-\d{2}/)
})

test('§ 4.3 krok 2: odmawia niepustego celu, kopiuje też pusty wolumen i ostrzega przed KOPIA OK', () => {
  const block = BLOK_KOPII()
  assertInOrder(
    block.text,
    [
      'ls -A /to',
      'cp -a /from/. /to/',
      FILE_COUNT_CHECK,
      BYTE_COUNT_CHECK,
      'UWAGA: brak data.db, do tej kopii nie wrócisz blokiem B',
      'echo "KOPIA OK"',
    ],
    'krok 2',
  )
  assert.match(block.text, /\[ -z "\$\(ls -A \/to\)" \] \|\| \{ echo "BŁĄD/)
  assert.match(
    block.text,
    /\[ -s \/from\/data\.db \] \|\| echo "UWAGA: brak data\.db, do tej kopii nie wrócisz blokiem B"/,
  )
  assert.doesNotMatch(
    block.text,
    /test -s \/from\/data\.db \|\| \{/,
    'krok 2 nie może odmawiać przy braku data.db',
  )
})

test('§ 4.3 powrót: docker volume inspect, potem jedyne opróżnienie /to, na końcu POWRÓT OK', () => {
  const block = BLOK_POWROTU()
  assert.ok(block, 'brak bloku powrotu z docker volume inspect')
  assertInOrder(
    block.text,
    [
      'docker volume inspect',
      'test -s /from/data.db',
      'find /to -mindepth 1 -delete',
      'cp -a /from/. /to/',
      'echo "POWRÓT OK"',
    ],
    'powrót',
  )
  const deletingBlocks = codeBlocksOf(SEKCJA_43()).filter((item) => item.text.includes('-delete'))
  assert.equal(deletingBlocks.length, 1, 'kasowanie /to ma być tylko w bloku powrotu')
})

test('§ 4.3 powrót: wpisana nazwa kopii, obecny PB_ENCRYPTION_KEY i POWRÓT OK przed up', () => {
  const back = sectionBetween(SEKCJA_43(), '**Powrót do kopii')
  assert.match(back, /<nazwa-kopii>/)
  const keyAt = back.indexOf('PB_ENCRYPTION_KEY')
  assert.notEqual(keyAt, -1, 'powrót nie przywraca PB_ENCRYPTION_KEY')
  assert.ok(keyAt < back.indexOf('up -d'), 'PB_ENCRYPTION_KEY ma wrócić do .env przed up')
  assert.ok(back.indexOf('POWRÓT OK') < back.indexOf('up -d'), 'up dopiero po POWRÓT OK')
  assert.match(back, /^DC="docker compose /m)
})

test('§ 4.3: sudo -i tylko w prozie: na początku i po utracie połączenia; po błędzie krok 4 wskazuje logi API', () => {
  const section = SEKCJA_43()
  assert.ok(section.indexOf('sudo -i') < section.indexOf('```'), 'sudo -i przed pierwszym blokiem')
  assert.deepEqual(
    codeLinesOf(section).filter((line) => line.text.includes('sudo -i')),
    [],
    'sudo -i w bloku kodu',
  )
  const intro = section.slice(0, section.indexOf('```'))
  const reconnect = intro.split(/\n\s*\n/).find((paragraph) => /utracie połączenia/.test(paragraph))
  assert.ok(reconnect, 'brak akapitu o utracie połączenia przed pierwszym blokiem')
  assert.match(reconnect.replace(/\s+/g, ' '), /`sudo -i`.*`cd \/srv\/ordynariat`.*`DC=`/)
  assert.match(section, /cipher: message authentication failed/)
})

test('§ 4.3: obecny PB_ENCRYPTION_KEY zapisujesz przed zmianą .env, a wycofanie bez zmiany wolumenu też go przywraca', () => {
  const section = SEKCJA_43()
  assert.match(section, /Zanim zmienisz `\.env`, zapisz obecny `PB_ENCRYPTION_KEY`/)
  const untouched = sectionBetween(section, 'Przed dotknięciem wolumenu', 'Podczas kopiowania')
  const keyAt = untouched.indexOf('PB_ENCRYPTION_KEY')
  assert.ok(keyAt !== -1 && keyAt < untouched.indexOf('up -d'), 'brak przywrócenia klucza przed up')
})

test('§ 4.3: sprawdzenie miejsca obejmuje rozpakowany backup w katalogu tymczasowym restore.sh', () => {
  const section = SEKCJA_43()
  assert.match(section, /katalog\w* tymczasow/)
  assert.match(section, /rozpakowan/)
})

test('§ 4.3: nie powtarzaj kroku 2 po nieudanym odtworzeniu, powtórz tylko krok 3', () => {
  const section = SEKCJA_43()
  assert.match(section, /nie uruchamiaj ponownie kroku 2/)
  assert.match(section, /powtórz tylko krok 3/)
})

test('§ 4.3 krok 2: blok zajętości przed docker volume create, bez kopiowania przy działającym stacku', () => {
  assertLiveGuard(BLOK_KOPII(), 'docker volume create "$KOPIA"', 'krok 2')
})

test('§ 4.3 powrót: blok zajętości przed docker run, pb_data nietknięte przy działającym stacku', () => {
  assertLiveGuard(BLOK_POWROTU(), 'docker run --rm', 'powrót')
})

test('§ 4.3: każde sprawdzenie „|| {” kończy się exit 1 (krok 2 i powrót)', () => {
  assertChecksExit(BLOK_KOPII(), 'krok 2')
  assertChecksExit(BLOK_POWROTU(), 'powrót')
  assert.match(BLOK_POWROTU().text, /test -s \/from\/data\.db \|\| \{ echo "[^"]*"; exit 1; \}/)
})

test('§ 4.3: liczba plików i rozmiar porównane po kopiowaniu (krok 2 i powrót)', () => {
  assertInOrder(
    BLOK_KOPII().text,
    ['cp -a /from/. /to/', FILE_COUNT_CHECK, BYTE_COUNT_CHECK, 'echo "KOPIA OK"'],
    'krok 2',
  )
  assertInOrder(
    BLOK_POWROTU().text,
    ['cp -a /from/. /to/', FILE_COUNT_CHECK, BYTE_COUNT_CHECK, 'echo "POWRÓT OK"'],
    'powrót',
  )
})

test('§ 4.3 powrót: nazwa kopii raz w pierwszym wierszu KOPIA=, potem tylko "$KOPIA"', () => {
  const block = BLOK_POWROTU()
  assert.equal(block.text.split('\n')[0], 'KOPIA="<nazwa-kopii>"')
  assert.equal(block.text.split('<nazwa-kopii>').length - 1, 1, 'nazwa kopii ma być tylko w KOPIA=')
  assert.ok(block.text.split('"$KOPIA"').length - 1 >= 2, 'blok ma używać "$KOPIA" w obu miejscach')
})

test('§ 4.3: w nazwie kopii nie ma stałej daty, ani z myślnikami, ani bez', () => {
  const section = SEKCJA_43()
  assert.doesNotMatch(section, /\d{4}-\d{2}-\d{2}/)
  assert.doesNotMatch(section, /\d{8}/)
})

test('§ 4.3 krok 2: przy braku data.db krok 3 jest dozwolony, a UWAGA jest w prozie', () => {
  const prose = SEKCJA_43()
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
  assert.match(prose, /UWAGA: brak data\.db.*[Kk]rok 3 jest dozwolony/)
})

test('§ 4.3 krok 4: po złym kluczu powtarzasz cały blok kroku 4, nie pojedyncze up', () => {
  const text = sectionBetween(SEKCJA_43(), '**Krok 4 się nie udał:**', 'Na koniec usuń klucz')
  assert.match(text, /cały blok kroku 4/)
  assert.doesNotMatch(text, /uruchom ponownie `\$DC up -d --wait api web admin caddy`/)
})

test('§ 4.3 powrót: blok A zaczyna się od cd do repozytorium, po nim Sukces blokujący blok B', () => {
  const back = sectionBetween(SEKCJA_43(), '**Powrót do kopii')
  const blockA = codeBlocksOf(back).find((block) => block.text.includes('$DC down'))
  assert.ok(blockA, 'brak bloku A z $DC down')
  assertInOrder(blockA.text, ['cd /srv/ordynariat', 'DC="docker compose', '$DC down'], 'blok A')
  const beforeA = back.slice(0, back.indexOf('```'))
  assert.match(beforeA, /[Pp]o nowym logowaniu najpierw `sudo -i`/)
  const afterA = sectionBetween(back, '$DC down', '**B. Przywróć')
  assert.match(afterA, /Sukces: .*kodem 0.*`\$DC ps`.*nie uruchamiaj bloku B/)
})

test('§ 5.2, § 7 i § 11 zawierają blok z linią DC="..." do skopiowania', () => {
  const text = textOf(OPERACJE)
  for (const [start, end] of [
    ['### 5.2 ', '### 5.3 '],
    ['## 7. Częste problemy', '### 7.1 '],
    ['## 11. Pierwsze 10 minut', '## 12. '],
  ]) {
    const section = sectionBetween(text, start, end)
    assert.ok(
      codeBlocksOf(section).some((block) => /^DC="docker compose /m.test(block.text)),
      `${start}: brak bloku z DC="..."`,
    )
  }
})

test('dokumenty z runbookiem nie mają gołego docker compose logs|up|ps|stop|down|exec|restart', () => {
  const bare = /docker compose\s+(?:logs|up|ps|stop|down|exec|restart)\b/
  const docs = [
    'docs/architecture/operacje.md',
    'docs/architecture/sekrety.md',
    'docs/architecture/incydenty.md',
  ]
  const hits = docs.flatMap((rel) =>
    codeLinesOf(textOf(rel))
      .filter((line) => bare.test(line.text))
      .map((line) => `${rel}:${line.line}: ${line.text.trim()}`),
  )
  assert.deepEqual(hits, [])
})

// Zakaz („NIE używaj `docker compose down -v`”) nie jest poleceniem do skopiowania.
test('operacje.md nie ma gołego docker compose w prozie (jest $DC z definicją DC)', () => {
  assert.deepEqual(
    matchingLines(OPERACJE, /`docker compose (?:logs|up|ps|stop|down|exec|restart)\b/).filter(
      (hit) => !/NIE /.test(hit),
    ),
    [],
  )
})

test('Select-String tylko przy podpisanej alternatywie dla PowerShella, nigdy w poleceniu dla bash', () => {
  assert.deepEqual(
    PRODUCTION_DOCS.flatMap((doc) => matchingLines(doc, /Select-String/)).filter(
      (hit) => !/PowerShell/.test(hit),
    ),
    [],
  )
})

test('incydenty.md: logi kontenerów przez $DC logs, nie przez nieistniejące nazwy docker logs', () => {
  const doc = 'docs/architecture/incydenty.md'
  assert.deepEqual(matchingLines(doc, /\bdocker logs\b/), [])
  const text = textOf(doc)
  assert.match(text, /\$DC logs --since 48h api/)
  assert.match(text, /\$DC logs --since 48h caddy/)
})

test('incydenty.md krok 2: blok zabezpieczenia dowodów działa jako root (sudo -i raz)', () => {
  const section = sectionBetween(textOf('docs/architecture/incydenty.md'), '### Krok 2', '### Krok 3')
  assert.equal(section.split('sudo -i').length - 1, 1)
  assert.ok(section.indexOf('sudo -i') < section.indexOf('```'), 'sudo -i przed blokiem')
})
