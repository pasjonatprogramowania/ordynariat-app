// Runbook serwera produkcyjnego (#714): polecenia i procedury w dokumentach
// mają pasować do docker-compose.yml. Nazwy wymaganych zmiennych są czytane
// z compose (${NAZWA:?...}), nie wpisane na sztywno.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runBashCommand } from '../integration/_bash.mjs'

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

// Fragment bloku kodu od wiersza zaczynającego się od `start` do zamykającego `fi`.
function guardedCheckOf(blockText, start) {
  const lines = blockText.split('\n')
  const from = lines.findIndex((line) => line.startsWith(start))
  assert.notEqual(from, -1, `brak fragmentu „${start}”`)
  const to = lines.findIndex((line, index) => index > from && line.trim() === 'fi')
  assert.notEqual(to, -1, 'brak domknięcia fi')
  return lines.slice(from, to + 1).join('\n')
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
      .filter((line) => !/^\s*#/.test(line.text))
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
  // Komentarz może tłumaczyć zachowanie stderr, ale żadne polecenie nie używa docker logs.
  assert.deepEqual(
    codeLinesOf(textOf(doc))
      .filter((line) => !/^\s*#/.test(line.text))
      .filter((line) => /\bdocker logs\b/.test(line.text))
      .map((line) => `${doc}:${line.line}: ${line.text.trim()}`),
    [],
  )
  const text = textOf(doc)
  assert.match(text, /\$DC logs --since 48h api/)
  assert.match(text, /\$DC logs --since 48h caddy/)
})

test('incydenty.md krok 2: blok zabezpieczenia dowodów działa jako root (sudo -i raz)', () => {
  const section = sectionBetween(textOf('docs/architecture/incydenty.md'), '### Krok 2', '### Krok 3')
  assert.equal(section.split('sudo -i').length - 1, 1)
  assert.ok(section.indexOf('sudo -i') < section.indexOf('```'), 'sudo -i przed blokiem')
})

const INCYDENTY = 'docs/architecture/incydenty.md'
const KROK_1_INCYDENTOW = () => sectionBetween(textOf(INCYDENTY), '### Krok 1', '### Krok 2')

// Powstrzymanie wycieku nie może skasować logów: stop zachowuje json-file,
// a up (także zwykłe, po zmianie .env), start, restart, run, down i rm
// odtwarzają kontenery razem z ich logami.
test('incydenty.md: przed zapisem api.log i caddy.log żaden blok nie ma up, start, restart, run, down ani rm', () => {
  const blocks = codeBlocksOf(textOf(INCYDENTY))
  const evidence = blocks.findIndex(
    (block) => /\$DC logs --since 48h api/.test(block.text) && /\$DC logs --since 48h caddy/.test(block.text),
  )
  assert.notEqual(evidence, -1, 'brak bloku zapisującego api.log i caddy.log')
  const commandsBefore = blocks
    .slice(0, evidence)
    .flatMap((block) => block.text.split('\n'))
    .filter((line) => !/^\s*#/.test(line))
  assert.deepEqual(
    commandsBefore.filter((line) => /\b(?:up|start|restart|run|down|rm)\b/.test(line)),
    [],
  )
})

// Dowody: bez 2>&1, ciasne uprawnienia, logi dostępu Caddy z wolumenu, auxiliary.db,
// sumy kontrolne także dla podkatalogu i widoczny wynik zamiast cichego przejścia dalej.
test('incydenty.md krok 2: cd, umask przed mkdir, bez 2>&1, caddy_logs, auxiliary.db i DOWODY OK', () => {
  const block = codeBlocksOf(KROK_2_INCYDENTOW()).find(
    (item) => /\$DC logs --since 48h api/.test(item.text) && /\$DC logs --since 48h caddy/.test(item.text),
  )
  assert.ok(block, 'brak bloku dowodów')
  assert.equal(block.text.split('\n')[0], 'cd /srv/ordynariat')
  assertInOrder(block.text, ['umask 077', 'mkdir -p "$EVID"'], 'dowody')
  assert.doesNotMatch(block.text, /2>&1/)
  assert.match(
    block.text,
    /cp -a \/var\/lib\/docker\/volumes\/caddy_logs\/_data\/\. "\$EVID\/caddy-access\/"/,
  )
  assertInOrder(
    block.text,
    [
      '[ -f /var/lib/docker/volumes/pb_data/_data/auxiliary.db ]',
      'sqlite3 /var/lib/docker/volumes/pb_data/_data/auxiliary.db ".backup',
    ],
    'auxiliary.db',
  )
  assert.match(block.text, /find "\$EVID" -type f[^\n]*sha256sum[^\n]*> "\$EVID\/SHA256SUMS"/)
  assert.doesNotMatch(block.text, /^\s*(?:set -e|set -o errexit|exit)\b/m)
  assert.match(KROK_2_INCYDENTOW(), /Bez linii DOWODY OK nie wykonuj żadnego dalszego kroku\./)
})

// Końcowe sprawdzenie bloku dowodów uruchamiane w katalogu tymczasowym.
function evidenceBlock() {
  const block = codeBlocksOf(textOf(INCYDENTY)).find((item) => item.text.includes('echo "DOWODY OK"'))
  assert.ok(block, 'brak bloku dowodów z DOWODY OK')
  return block.text
}

// Blok dowodów z podstawionymi ścieżkami tymczasowymi; stubs w PATH emulują
// docker, sqlite3, cp i sha256sum (flagi przez zmienne środowiskowe).
function runEvidence(options = {}) {
  const { env = {}, noDataDb = false, noAux = true, emptyCaddyAccess = false } = options
  const block = evidenceBlock()
    .replaceAll('/srv/ordynariat', '${T}/repo')
    .replaceAll('/var/evidence', '${T}/evidence')
    .replaceAll('/var/lib/docker/volumes', '${T}/volumes')
  const script = [
    'T="$(mktemp -d)"',
    'mkdir -p "$T/repo" "$T/evidence" "$T/volumes/caddy_logs/_data" "$T/volumes/pb_data/_data" "$T/bin"',
    emptyCaddyAccess ? '' : 'echo "log dostepu" > "$T/volumes/caddy_logs/_data/access.log"',
    noDataDb ? '' : 'echo "baza" > "$T/volumes/pb_data/_data/data.db"',
    noAux ? '' : 'echo "aux" > "$T/volumes/pb_data/_data/auxiliary.db"',
    'ORIG_CP="$(command -v cp)"; ORIG_SHA="$(command -v sha256sum)"; export ORIG_CP ORIG_SHA',
    `cat > "$T/bin/docker" <<'DOCKER'
#!/bin/sh
case " $* " in
  *" ps -aq api "*)
    if [ "$MISSING_API" != 1 ]; then echo cid-api; fi
    ;;
  *" ps -aq caddy "*)
    if [ "$MISSING_CADDY" != 1 ]; then echo cid-caddy; fi
    ;;
  *" logs --since 48h api "*)
    [ "$FAIL_API_LOGS" = 1 ] && exit 1
    [ "$EMPTY_LOGS" = 1 ] || echo "log api"
    ;;
  *" logs --since 48h caddy "*)
    [ "$FAIL_CADDY_LOGS" = 1 ] && exit 1
    [ "$EMPTY_LOGS" = 1 ] || echo "log caddy"
    ;;
esac
DOCKER`,
    `cat > "$T/bin/sqlite3" <<'SQLITE'
#!/bin/sh
case "$2" in
  .backup*)
    dest=\${2#".backup '"}
    dest=\${dest%"'"}
    case "$1" in
      *auxiliary.db)
        [ "$FAIL_AUX_BACKUP" = 1 ] && exit 1
        ;;
      *)
        [ "$FAIL_DATA_BACKUP" = 1 ] && exit 1
        ;;
    esac
    if [ ! -s "$1" ]; then : > "$dest"; exit 0; fi
    cp "$1" "$dest"
    ;;
  *)
    [ "$FAIL_ACCESS_LOGS" = 1 ] && exit 1
    if [ ! -s "$1" ]; then
      [ -e "$1" ] || : > "$1"
      echo "Error: no such table: access_logs" >&2
      exit 1
    fi
    echo "2026-01-01,u1,p1,view,1"
    ;;
esac
SQLITE`,
    `cat > "$T/bin/cp" <<'CP'
#!/bin/sh
[ "$FAIL_CP" = 1 ] && exit 1
exec "$ORIG_CP" "$@"
CP`,
    `cat > "$T/bin/sha256sum" <<'SHA'
#!/bin/sh
[ "$FAIL_SHA256" = 1 ] && exit 1
exec "$ORIG_SHA" "$@"
SHA`,
    'chmod +x "$T/bin/docker" "$T/bin/sqlite3" "$T/bin/cp" "$T/bin/sha256sum"',
    ...Object.entries(env).map(([key, value]) => `export ${key}="${value}"`),
    'export PATH="$T/bin:$PATH"',
    block,
    'rm -rf "$T"',
  ].join('\n')
  return runBashCommand(script)
}

function assertEvidenceFails(options, name) {
  const result = runEvidence(options)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(`BŁĄD: brakuje:.*${name}.*- nie przechodź dalej`))
  assert.doesNotMatch(result.stdout, /DOWODY OK/)
}

test('incydenty.md: wszystkie dowody zapisane i puste logi dają DOWODY OK', () => {
  for (const options of [{}, { noAux: false }, { env: { EMPTY_LOGS: '1' } }]) {
    const result = runEvidence(options)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^DOWODY OK$/m)
    assert.doesNotMatch(result.stdout, /BŁĄD/)
  }
})

test('incydenty.md: puste caddy-access i brak auxiliary.db dają UWAGA przed DOWODY OK', () => {
  for (const [options, warning] of [
    [{ emptyCaddyAccess: true }, 'UWAGA: caddy-access jest puste'],
    [{ noAux: true }, 'UWAGA: brak auxiliary.db'],
  ]) {
    const result = runEvidence(options)
    assert.equal(result.status, 0, result.stderr)
    const warningAt = result.stdout.indexOf(warning)
    const okAt = result.stdout.indexOf('DOWODY OK')
    assert.notEqual(warningAt, -1, `brak „${warning}”`)
    assert.ok(warningAt < okAt, 'UWAGA po DOWODY OK')
    assert.doesNotMatch(result.stdout, /BŁĄD/)
  }
})

test('incydenty.md: każdy pojedynczy błąd dowodów daje BŁĄD z nazwą i nigdy DOWODY OK', () => {
  for (const [options, name] of [
    [{ env: { FAIL_API_LOGS: '1' } }, 'api\\.log'],
    [{ env: { FAIL_CADDY_LOGS: '1' } }, 'caddy\\.log'],
    [{ env: { MISSING_API: '1' } }, 'api\\.log'],
    [{ env: { MISSING_CADDY: '1' } }, 'caddy\\.log'],
    [{ env: { FAIL_CP: '1' } }, 'caddy-access'],
    [{ noDataDb: true }, 'data\\.db'],
    [{ env: { FAIL_DATA_BACKUP: '1' } }, 'data\\.db'],
    [{ noAux: false, env: { FAIL_AUX_BACKUP: '1' } }, 'auxiliary\\.db'],
    [{ env: { FAIL_ACCESS_LOGS: '1' } }, 'access_logs\\.csv'],
    [{ env: { FAIL_SHA256: '1' } }, 'SHA256SUMS'],
  ]) {
    assertEvidenceFails(options, name)
  }
})

test('incydenty.md krok 2: po BŁĄD czytelnik usuwa przyczynę i powtarza cały blok', () => {
  const prose = KROK_2_INCYDENTOW().replace(/```[\s\S]*?```/g, '')
  assert.match(prose, /BŁĄD[\s\S]{0,120}usuń przyczynę/i)
  assert.match(prose, /wklej cały blok ponownie/i)
  assert.match(prose, /administrator danych/i)
})

test('incydenty.md krok 1: po nowym logowaniu sudo -i, cd /srv/ordynariat i DC= przed stop caddy', () => {
  const section = KROK_1_INCYDENTOW()
  const sudoAt = section.indexOf('sudo -i')
  assert.notEqual(sudoAt, -1, 'krok 1 nie mówi o sudo -i')
  assert.ok(sudoAt < section.indexOf('```'), 'sudo -i przed blokiem')
  const block = codeBlocksOf(section)[0]
  assert.ok(block, 'brak bloku w kroku 1')
  assertInOrder(block.text, ['cd /srv/ordynariat', 'DC="docker compose', '$DC stop caddy'], 'krok 1')
})

test('żaden dokument nie odwołuje się do nieistniejącego pliku klucza .age/key.txt', () => {
  assert.deepEqual(
    PRODUCTION_DOCS.flatMap((doc) => matchingLines(doc, /\.age\/key\.txt/)),
    [],
  )
})

// backup.sh pakuje katalog roboczy ($WORKDIR = $DEST/$DIRNAME), w którym data.db
// leży na wierzchu. Po rozpakowaniu z --strip-components=1 baza jest w $KATALOG/data.db.
test('operacje.md § 12.5: rozpakowanie w katalogu tymczasowym, data.db u korzenia', () => {
  const block = codeBlocksOf(sectionOf(OPERACJE, '### 12.5 '))[0]
  assert.ok(block, 'brak bloku w § 12.5')
  assertInOrder(
    block.text,
    [
      'KATALOG="$(mktemp -d)"',
      'tar -xzf - -C "$KATALOG" --strip-components=1',
      'sqlite3 "$KATALOG/data.db" "PRAGMA integrity_check;"',
    ],
    '§ 12.5',
  )
  assert.match(block.text, /age -d -i \/root\/\.age\/ordynariat\.txt "\$BACKUP"/)
  assert.doesNotMatch(block.text, /pb_data\/data\.db|restore-check/)
  const backup = readFileSync(join(ROOT, 'infra/scripts/backup.sh'), 'utf8')
  assert.match(backup, /DB_FILE="\$WORKDIR\/data\.db"/)
  assert.match(backup, /tar -czf - -C "\$DEST" "\$DIRNAME"/)
})

// #739: ludzie wklejają całe bloki, więc polecenie warunkowe albo niszczące nie
// może stać w tym samym bloku co sprawdzenie, od którego zależy.
const KROK_2_INCYDENTOW = () => sectionBetween(textOf(INCYDENTY), '### Krok 2', '### Krok 3')

test('incydenty.md: $DC stop api nigdy w jednym bloku ani wierszu ze $DC stop caddy', () => {
  const text = textOf(INCYDENTY)
  for (const line of codeLinesOf(text)) {
    assert.ok(
      !(/stop caddy/.test(line.text) && /stop api/.test(line.text)),
      `wiersz ${line.line}: stop api razem ze stop caddy`,
    )
  }
  for (const block of codeBlocksOf(text)) {
    assert.ok(
      !(block.text.includes('$DC stop caddy') && block.text.includes('$DC stop api')),
      `blok ${block.line}: stop api razem ze stop caddy`,
    )
  }
})

test('incydenty.md krok 1: notatka o firewallu to proza, nie polecenie w bloku', () => {
  const prose = KROK_1_INCYDENTOW().replace(/```[\s\S]*?```/g, '')
  assert.match(prose, /firewall/i)
  assert.deepEqual(
    codeLinesOf(KROK_1_INCYDENTOW()).filter((line) => /firewall|adres IP/i.test(line.text)),
    [],
  )
})

test('incydenty.md krok 2: unieważnienie sesji skryptem, up api, a Caddy dopiero na końcu', () => {
  const blocks = codeBlocksOf(KROK_2_INCYDENTOW())
  // linesOf skleja kontynuację po backslashu, więc polecenie to jeden logiczny wiersz.
  const revoke = blocks.findIndex((block) =>
    /\$DC stop api && \$DC run --rm -T --no-deps --entrypoint node api\s+--input-type=module - < infra\/scripts\/revoke-all-sessions\.mjs/.test(
      block.text,
    ),
  )
  assert.notEqual(revoke, -1, 'brak bloku unieważnienia sesji')

  // Ten sam skrypt i ta sama komenda co w sekrety.md § 4.3.
  assert.match(
    textOf('docs/architecture/sekrety.md'),
    /\$DC stop api && \$DC run --rm -T --no-deps --entrypoint node api\s+--input-type=module - < infra\/scripts\/revoke-all-sessions\.mjs/,
  )

  const apiUp = blocks.findIndex((block) =>
    /^\$DC up -d --wait api && \$DC restart push-worker media-worker$/m.test(block.text),
  )
  assert.notEqual(apiUp, -1, 'brak bloku uruchomienia API i restartu workerów')
  const caddyUp = blocks.findIndex((block) => /\$DC up -d --wait api web admin caddy/.test(block.text))
  assert.notEqual(caddyUp, -1, 'brak bloku ponownego uruchomienia Caddy')
  assert.ok(revoke < apiUp && apiUp < caddyUp, 'kolejność: sesje → api → Caddy')

  const prose = KROK_2_INCYDENTOW().replace(/```[\s\S]*?```/g, '')
  assert.match(prose, /Unieważniono sesje/)
  assert.match(prose, /restart[^.]*nikogo nie wylogowuje/i)
  assert.match(prose, /push-worker[^.]*po błędzie/i)
  assert.match(prose, /200[^.]*pustą listą/i)
})

test('operacje.md § 12.5: integrity_check i rm -rf w osobnych blokach, katalog to KATALOG', () => {
  const section = sectionOf(OPERACJE, '### 12.5 ')
  for (const block of codeBlocksOf(section)) {
    assert.ok(
      !(block.text.includes('integrity_check') && block.text.includes('rm -rf')),
      `blok ${block.line}: integrity_check razem z rm -rf`,
    )
  }
  assert.doesNotMatch(section, /\bTMP\b/)
  const checkBlock = codeBlocksOf(section).find((block) => block.text.includes('integrity_check'))
  assert.match(checkBlock.text, /KATALOG="\$\(mktemp -d\)"/)
  const backupBlock = codeBlocksOf(section).find((block) => block.text.includes('backup.sh'))
  assert.match(backupBlock.text, /^cd \/srv\/ordynariat\n/, 'backup bez cd do repozytorium')
})

test('operacje.md § 12.5: rozpakowane dane osobowe kasowane po analizie, rm po sprawdzeniu', () => {
  const section = sectionOf(OPERACJE, '### 12.5 ')
  assert.match(section, /dane osobowe[\s\S]{0,80}usuń[\s\S]{0,40}katalog/i)
  const blocks = codeBlocksOf(section)
  const check = blocks.findIndex((block) => block.text.includes('integrity_check'))
  const remove = blocks.findIndex((block) => block.text.includes('rm -rf'))
  assert.notEqual(check, -1, 'brak bloku ze sprawdzeniem')
  assert.notEqual(remove, -1, 'brak bloku z rm -rf')
  assert.ok(remove > check, 'rm -rf przed sprawdzeniem spójności')
})

test('incydenty.md krok 1: podejrzany sekret tylko unieważniony u dostawcy, .env i up po dowodach', () => {
  const prose = KROK_1_INCYDENTOW()
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
  assert.match(prose, /unieważnij go tylko u dostawcy/i)
  assert.match(prose, /zwykłe `\$DC up` po zmianie `\.env` odtwarza kontener i kasuje jego logi/i)
})

const SEKCJA_125 = () => sectionOf(OPERACJE, '### 12.5 ')
const CHECK_125 = () => guardedCheckOf(codeBlocksOf(SEKCJA_125())[0].text, 'KATALOG="$(mktemp -d)"')

test('operacje.md § 12.5: sudo -i i klucz age w prozie, shred klucza po sprawdzeniu', () => {
  const section = SEKCJA_125()
  assert.ok(section.indexOf('sudo -i') < section.indexOf('```'), 'sudo -i przed blokiem')
  assert.match(section, /\/root\/\.age\/ordynariat\.txt/)
  const blocks = codeBlocksOf(section)
  const check = blocks.findIndex((block) => block.text.includes('integrity_check'))
  const shred = blocks.findIndex((block) => block.text.includes('shred -u /root/.age/ordynariat.txt'))
  assert.notEqual(check, -1, 'brak bloku ze sprawdzeniem')
  assert.notEqual(shred, -1, 'brak bloku usunięcia klucza')
  assert.ok(shred > check, 'shred przed sprawdzeniem')
})

// Sprawdzenie § 12.5 nie może wypisać ok, gdy rozpakowanie się nie udało:
// sqlite3 utworzyłby pusty plik, a integrity_check powiedziałby ok.
function runCheck125(scenario) {
  const payload = {
    fail: '',
    'no-data':
      'mkdir -p "$T/src/pilgrims"; echo dane > "$T/src/pilgrims/inne.txt"; tar -czf "$T/payload" -C "$T/src" pilgrims',
    good: 'mkdir -p "$T/src/pilgrims"; echo dane > "$T/src/pilgrims/data.db"; tar -czf "$T/payload" -C "$T/src" pilgrims',
  }[scenario]
  const script = [
    'T="$(mktemp -d)"; export T',
    'mkdir -p "$T/bin"',
    ...(payload ? [payload, 'T_PAYLOAD="$T/payload"; export T_PAYLOAD'] : []),
    `cat > "$T/bin/age" <<'AGE'
#!/bin/sh
if [ -n "$T_PAYLOAD" ] && [ -f "$T_PAYLOAD" ]; then cat "$T_PAYLOAD"; exit 0; fi
echo "age: nie można odszyfrować" >&2
exit 1
AGE`,
    `cat > "$T/bin/sqlite3" <<'SQL'
#!/bin/sh
echo ok
: > "$T/sqlite-called"
SQL`,
    'chmod +x "$T/bin/age" "$T/bin/sqlite3"',
    'export PATH="$T/bin:$PATH"',
    'BACKUP="$T/backup.tar.gz.age"; : > "$BACKUP"',
    CHECK_125(),
    'test ! -e "$T/sqlite-called" || echo SQLITE_WYWOŁANY',
    '[ -z "${KATALOG:-}" ] || rm -rf "$KATALOG"',
    'rm -rf "$T"',
  ].join('\n')
  return runBashCommand(script)
}

test('operacje.md § 12.5: sprawdzenie nie wypisuje ok, gdy age albo tar zawiodły', () => {
  const fail = runCheck125('fail')
  assert.match(fail.stdout, /BŁĄD: kopia nie dała się odszyfrować albo rozpakować/)
  assert.doesNotMatch(fail.stdout, /\bok\b/)
  assert.doesNotMatch(fail.stdout, /SQLITE_WYWOŁANY/)

  const noData = runCheck125('no-data')
  assert.match(noData.stdout, /BŁĄD: kopia nie dała się odszyfrować albo rozpakować/)
  assert.doesNotMatch(noData.stdout, /\bok\b/)
  assert.doesNotMatch(noData.stdout, /SQLITE_WYWOŁANY/)

  const good = runCheck125('good')
  assert.match(good.stdout, /^ok$/m)
  assert.match(good.stdout, /SQLITE_WYWOŁANY/)
})

test('operacje.md § 12.6: dowody między unieważnieniem a wdrożeniem, bez wykonywalnego up', () => {
  const section = sectionOf(OPERACJE, '### 12.6 ')
  const blocks = codeBlocksOf(section)
  const revoke = blocks.findIndex((block) => /Unieważnij sekret u dostawcy/.test(block.text))
  assert.notEqual(revoke, -1, 'brak bloku z unieważnieniem u dostawcy')
  for (const block of blocks) {
    assert.doesNotMatch(block.text, /\$DC up\b/, 'wykonywalne up w bloku § 12.6')
  }
  assert.match(section, /\[`?sekrety\.md`?[^\]]*§ 6[^\]]*\]\(sekrety\.md#[^)]+\)/)
  assert.match(section, /PB_ENCRYPTION_KEY[\s\S]{0,160}§ 4\.2/)
  assertInOrder(section, ['Unieważnij sekret u dostawcy', 'incydenty.md', 'sekrety.md'], '§ 12.6')
})

test('rodo.md: dowody przed rotacją kluczy na serwerze', () => {
  const [line] = matchingLines('docs/architecture/rodo.md', /Incydenty \(72 h\)/)
  assert.ok(line, 'brak wiersza „Incydenty (72 h)”')
  const evidence = line.indexOf('zabezpiecza')
  const rotate = line.indexOf('rotuje')
  assert.notEqual(evidence, -1, 'brak zabezpieczenia dowodów')
  assert.notEqual(rotate, -1, 'brak rotacji kluczy')
  assert.ok(evidence < rotate, 'rotacja przed dowodami')
})

test('sekrety.md § 6: unieważnienie sesji, PB_ENCRYPTION_KEY tylko § 4.2, wdrożenie per sekret', () => {
  const section = sectionOf('docs/architecture/sekrety.md', '## 6. ')
  assert.match(section, /Unieważnij wszystkie sesje/)
  const step3 = sectionBetween(section, '3. **', '4. **')
  assert.match(step3, /PB_ENCRYPTION_KEY[\s\S]{0,120}§ 4\.2/)
  assert.doesNotMatch(step3, /\$DC up -d --wait api/)
  assert.match(step3, /ICECAST_\*[\s\S]{0,60}icecast/)
  assert.match(step3, /VAPID_\*[\s\S]{0,60}push-worker/)
  assert.match(step3, /PB_WORKER_PASSWORD[\s\S]{0,60}api[\s\S]{0,30}push-worker/)
  assert.match(step3, /PB_MEDIA_WORKER_PASSWORD[\s\S]{0,60}api[\s\S]{0,30}media-worker/)
  assert.match(step3, /`\$DC`[\s\S]{0,80}`sudo -i`[\s\S]{0,80}`cd \/srv\/ordynariat`[\s\S]{0,80}§ 4/)
  assert.equal(section.split('$DC up -d --wait api').length - 1, 1)
  assert.ok(section.indexOf('PB_ADMIN_PASSWORD') < section.indexOf('$DC up -d --wait api'))
})

test('operacje.md § 12.5: BACKUP to pełna nazwa pliku, bez doklejania rozszerzenia', () => {
  const section = sectionOf(OPERACJE, '### 12.5 ')
  assert.match(section, /BACKUP=\/var\/backups\/ordynariat\/<pełna nazwa pliku>/)
  assert.doesNotMatch(section, /<plik>\.tar\.gz\.age/)
  assert.match(section, /pełną\s+nazwę[^.]*backup/i)
})

test('operacje.md § 12.6: bez up w blokach, ostrzeżenie o Caddy i § 4.2 dla PB_ENCRYPTION_KEY', () => {
  const section = sectionOf(OPERACJE, '### 12.6 ')
  for (const block of codeBlocksOf(section)) {
    assert.doesNotMatch(block.text, /\$DC up\b/, 'wykonywalne up w § 12.6')
  }
  assert.match(section, /Nie używaj `\$DC up -d` bez nazw usług/)
  assert.match(section, /Caddy[^.]*zatrzyman/i)
  assert.match(section, /incydenty\.md/)
  assert.match(section, /PB_ENCRYPTION_KEY[\s\S]{0,160}§ 4\.2/)
})

test('sekrety.md § 1: LIVE_MASS_SECRET i ICECAST_* mają właściwe usługi compose', () => {
  const doc = textOf('docs/architecture/sekrety.md')
  const live = matchingLines('docs/architecture/sekrety.md', /^\| `LIVE_MASS_SECRET`/)[0]
  const icecast = matchingLines('docs/architecture/sekrety.md', /^\| `ICECAST_SOURCE_PASSWORD`/)[0]
  assert.ok(live, 'brak wiersza LIVE_MASS_SECRET')
  assert.ok(icecast, 'brak wiersza ICECAST_*')
  assert.match(live, /\$DC up -d --wait api/)
  assert.doesNotMatch(live, /pocketbase/)
  assert.match(icecast, /\$DC up -d --wait icecast/)
  assert.doesNotMatch(icecast, /restart usługi `icecast`/)
  assert.match(doc, /\$DC up -d --wait icecast/)
})

test('sekrety.md § 4.15: dowody, kasowanie starych kopii, nowy klucz i dopiero start API (#814)', () => {
  const section = sectionOf('docs/architecture/sekrety.md', '### 4.15 ')
  const steps = [
    'DOWODY OK',
    '$DC stop api &&',
    'Skasowano kopie: 0.',
    'openssl rand',
    '$DC up -d --wait api',
  ]
  const positions = steps.map((step) => section.indexOf(step))
  assert.ok(!positions.includes(-1), `brak kroku: ${steps[positions.indexOf(-1)]}`)
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
  )
  // Kasowanie i start w osobnych blokach: wklejony w całości blok nie uruchomi API ze starym kluczem.
  const blocks = [...section.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1])
  assert.equal(blocks.filter((block) => block.includes('stop api') && block.includes('up -d')).length, 0)
})
