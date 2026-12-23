#!/usr/bin/env node
// R-11: generator i bramka dokumentu reguł dostępu.
// Źródłem prawdy jest apps/api/migrations/expected-schema.json (odzwierciedlenie migracji).
// Uruchomienie: node scripts/dump-rules.mjs          -> aktualizuje tabelę w dokumencie
//               node scripts/dump-rules.mjs --check  -> kod 1 przy rozjeździe
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SCHEMA_PATH = join(ROOT, 'apps', 'api', 'migrations', 'expected-schema.json')
const DOC_PATH = join(ROOT, 'docs', 'architecture', 'reguly-dostepu.md')
const ACTIONS = ['list', 'view', 'create', 'update', 'delete']
const RULE_KEY = {
  list: 'listRule',
  view: 'viewRule',
  create: 'createRule',
  update: 'updateRule',
  delete: 'deleteRule',
}

const escapeCell = (value) =>
  value === null || value === undefined ? '`null`' : `\`${String(value).replace(/\|/g, '\\|')}\``

const whoFor = (collection) => {
  if (collection === 'users') return 'właściciel rekordu; create: każdy (OTP); admin: wszystko'
  if (collection === 'pilgrimages' || collection === 'groups')
    return 'publiczne: opublikowane; admin: wszystko'
  if (collection === 'participants')
    return 'uczestnik: własny rekord; anonim: create przy otwartych zapisach; admin: wszystko'
  if (collection === 'access_logs' || collection === 'email_messages')
    return 'admin (odczyt); zapis tylko hook backendowy'
  if (collection === 'push_outbox')
    return 'brak dostępu przez API; zapis tylko hook; odczyt przez konto techniczne workera'
  if (collection === 'push_worker')
    return 'tylko logowanie techniczne (bez CRUD); rekord zakłada entrypoint API'
  if (collection === 'media_worker')
    return 'tylko logowanie techniczne (bez CRUD); rekord zakłada entrypoint API'
  if (collection === 'recording_categories')
    return 'pielgrzym: kategorie swojej pielgrzymki i wspólne; admin: własna pielgrzymka; superadmin: wspólne'
  if (collection === 'recordings')
    return 'pielgrzym: gotowe swojej pielgrzymki i wspólne; admin: własna pielgrzymka; worker: konwersja'
  if (collection === 'recording_sources')
    return 'admin własnej pielgrzymki; worker konwersji; plik chroniony tokenem'
  if (collection === 'chat_push_outbox') return 'tylko konto techniczne push_worker; zapis przez backend'
  if (collection === 'chat_key_backups' || collection === 'chat_user_keys')
    return 'wyłącznie właściciel klucza (user = @request.auth.id)'
  if (collection === 'chat_room_keys' || collection === 'chat_room_prefs')
    return 'wyłącznie uczestnik pokoju (user = @request.auth.id)'
  if (collection === 'chat_device_pairings')
    return 'wyłącznie właściciel (odczyt i usunięcie); zapis przez backend'
  if (collection === 'chat_message_archive') return 'brak dostępu przez API; zapis tylko hook'
  if (collection.startsWith('chat_'))
    return 'uczestnicy pokoju/grupy; opiekun grupy; admin pielgrzymki; superadmin'
  if (['songs', 'prayers', 'plan_days', 'events', 'map_points'].includes(collection)) {
    return 'publiczne: opublikowane treści; admin: wszystko'
  }
  return 'wyłącznie właściciel (`user = @request.auth.id`)'
}

export function buildRows(schema) {
  const rows = []
  const collections = schema.collections ?? {}
  for (const collection of Object.keys(collections).sort()) {
    const entry = collections[collection]
    const row = { collection }
    for (const action of ACTIONS) {
      row[action] = entry[RULE_KEY[action]] ?? null
    }
    rows.push(row)
  }
  return rows
}

export function renderTable(schema) {
  const lines = [
    '| Kolekcja | `list` | `view` | `create` | `update` | `delete` | Kto przechodzi |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const row of buildRows(schema)) {
    lines.push(
      `| \`${row.collection}\` | ${escapeCell(row.list)} | ${escapeCell(row.view)} | ${escapeCell(
        row.create,
      )} | ${escapeCell(row.update)} | ${escapeCell(row.delete)} | ${whoFor(row.collection)} |`,
    )
  }
  return lines.join('\n')
}

export function checkDoc(doc, schema) {
  const missing = []
  const section1 = doc.slice(doc.indexOf('## 1.'), doc.indexOf('## 2.'))
  for (const row of buildRows(schema)) {
    for (const action of ACTIONS) {
      const rule = row[action]
      const literal = rule === null || rule === undefined ? 'null' : String(rule).replace(/\|/g, '\\|')
      if (!section1.includes(literal)) {
        missing.push(`${row.collection}.${action}: brak reguły ${literal}`)
      }
    }
    if (!section1.includes(`\`${row.collection}\``)) {
      missing.push(`${row.collection}: brak wiersza w tabeli`)
    }
  }
  return missing
}

export function suspiciousRules(schema) {
  const findings = []
  const personal = new Set([
    'users',
    'participants',
    'access_logs',
    'email_messages',
    'push_subscriptions',
    'favorites',
    'user_points',
  ])
  for (const row of buildRows(schema)) {
    for (const action of ACTIONS) {
      const rule = row[action]
      if (rule === '') {
        findings.push(`${row.collection}.${action}: pusta reguła (dostęp publiczny)`)
      }
      if (typeof rule === 'string' && !rule.includes('@request.auth') && personal.has(row.collection)) {
        findings.push(`${row.collection}.${action}: reguła bez @request.auth`)
      }
      if (typeof rule === 'string' && rule.replace(/@request\.auth\.id/g, 'AUTH').includes('.id != ""')) {
        findings.push(`${row.collection}.${action}: wzorzec .id != ""`)
      }
    }
  }
  return findings
}

export function applyTable(doc, schema) {
  const table = renderTable(schema)
  const start = doc.indexOf('| Kolekcja | `list`')
  if (start < 0) throw new Error('Nie znaleziono tabeli reguł w dokumencie')
  const rest = doc.slice(start)
  const endOffset = rest.indexOf('\n\n')
  const end = endOffset < 0 ? doc.length : start + endOffset
  return `${doc.slice(0, start)}${table}${doc.slice(end)}`
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'))
  const doc = readFileSync(DOC_PATH, 'utf8')
  if (process.argv.includes('--check')) {
    const missing = checkDoc(doc, schema)
    for (const finding of missing) console.error(`reguly-dostepu.md: ${finding}`)
    const suspicious = suspiciousRules(schema)
    for (const finding of suspicious) console.warn(`OSTRZEŻENIE: ${finding}`)
    if (missing.length > 0) {
      console.error('Uruchom: node scripts/dump-rules.mjs')
      process.exit(1)
    }
    console.log(
      `OK: ${buildRows(schema).length} kolekcji, 0 rozjazdów, ${suspicious.length} podejrzanych reguł`,
    )
  } else {
    writeFileSync(DOC_PATH, applyTable(doc, schema), 'utf8')
    console.log(`Zapisano ${DOC_PATH}`)
  }
}
