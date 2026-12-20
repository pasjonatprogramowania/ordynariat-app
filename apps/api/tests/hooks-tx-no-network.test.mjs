// #559: transakcje zapisu nie wykonują wywołań sieciowych, sprzątanie po
// usunięciu wiadomości czatu idzie w transakcjach, a migracja indeksów jest
// addytywna i w pełni odwracalna.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HOOKS_DIR = fileURLToPath(new URL('../hooks/', import.meta.url))
const MIGRATION = fileURLToPath(new URL('../migrations/1751010900_perf_query_indexes.js', import.meta.url))
const CHAT_DELETE = fileURLToPath(new URL('../hooks/chatMessageDelete.pb.js', import.meta.url))

function jsFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...jsFiles(full))
    else if (entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

// Wycina każdy blok `$app.runInTransaction(...)` prostym zliczaniem nawiasów
// klamrowych (od pierwszego `{` po wywołaniu do zrównoważenia).
function transactionBlocks(source) {
  const marker = '$app.runInTransaction('
  const blocks = []
  let at = source.indexOf(marker)
  while (at !== -1) {
    const open = source.indexOf('{', at + marker.length)
    if (open === -1) break
    let depth = 0
    let end = -1
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}') {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end === -1) break
    blocks.push(source.slice(open, end + 1))
    at = source.indexOf(marker, end + 1)
  }
  return blocks
}

test('transakcje w hooks/ nie wykonują wywołań sieciowych (#559)', () => {
  const forbidden = ['$http.send', 'newMailClient', 'sendMail', 'fetch(']
  let checked = 0
  for (const file of jsFiles(HOOKS_DIR)) {
    const blocks = transactionBlocks(readFileSync(file, 'utf8'))
    for (const block of blocks) {
      checked++
      for (const call of forbidden) {
        assert.ok(!block.includes(call), `${file}: ${call} wewnątrz $app.runInTransaction`)
      }
    }
  }
  assert.ok(checked > 0, 'znaleziono co najmniej jedną transakcję')
})

test('chatMessageDelete: pins, głosy ankiety i reply_preview sprzątane w transakcji (#559)', () => {
  const blocks = transactionBlocks(readFileSync(CHAT_DELETE, 'utf8'))
  const hasBlock = (...needles) => blocks.some((block) => needles.every((needle) => block.includes(needle)))

  assert.ok(hasBlock("'chat_pins'", 'txApp.delete'), 'usuwanie przypięć w transakcji')
  assert.ok(
    hasBlock("'chat_poll_votes'", 'txApp.delete', "'chat_polls'", 'txApp.saveNoValidate'),
    'głosy i zamknięcie ankiety w transakcji',
  )
  assert.ok(hasBlock("'reply_preview'", 'txApp.save'), 'czyszczenie reply_preview w transakcji')
})

const EXPECTED_INDEXES = [
  'idx_participants_pilgrimage_group',
  'idx_participants_pilgrimage_status',
  'idx_news_pilgrimage_published_at',
  'idx_user_points_user_pilgrimage',
  'idx_access_logs_pilgrimage_created',
  'idx_email_messages_to_template_created',
  'idx_chat_messages_reply_to',
  'idx_chat_messages_room_deleted_created',
  'idx_chat_reactions_user',
  'idx_chat_pins_message',
  'idx_chat_push_outbox_message',
  'idx_chat_poll_votes_poll',
]

const COLLECTIONS = [
  'participants',
  'news',
  'user_points',
  'access_logs',
  'email_messages',
  'chat_messages',
  'chat_reactions',
  'chat_pins',
  'chat_push_outbox',
  'chat_poll_votes',
]

const PRE_EXISTING = {
  chat_messages: 'CREATE INDEX `idx_chat_messages_room_created` ON `chat_messages` (`room`, `created`)',
  chat_poll_votes: 'CREATE INDEX `idx_chat_poll_votes_poll_user` ON `chat_poll_votes` (`poll`, `user`)',
}

function loadMigration() {
  let up
  let down
  vm.runInNewContext(readFileSync(MIGRATION, 'utf8'), {
    migrate: (u, d) => {
      up = u
      down = d
    },
  })
  return { up, down }
}

function fakeApp() {
  const collections = new Map()
  for (const name of COLLECTIONS) collections.set(name, { name, indexes: [] })
  for (const [name, sql] of Object.entries(PRE_EXISTING)) collections.get(name).indexes.push(sql)
  const saved = []
  return {
    collections,
    saved,
    findCollectionByNameOrId(name) {
      const col = collections.get(name)
      if (!col) throw new Error(`nie ma kolekcji ${name}`)
      return col
    },
    save(col) {
      saved.push(col.name)
    },
  }
}

// Indeks kolekcji liczony po dokładnej nazwie w backtickach (bez prefiksów).
function countIndex(app, collection, name) {
  const needle = `\`${name}\``
  return app.collections.get(collection).indexes.filter((sql) => sql.includes(needle)).length
}

function allIndexes(app) {
  return COLLECTIONS.map((name) => [...app.collections.get(name).indexes])
}

test('migracja indeksów: up dodaje 12 indeksów, jest idempotentna, down je cofa (#559)', () => {
  const { up, down } = loadMigration()
  const app = fakeApp()

  up(app)
  for (const name of EXPECTED_INDEXES) {
    const owners = COLLECTIONS.filter((c) => countIndex(app, c, name) === 1)
    assert.equal(owners.length, 1, `${name} dodany dokładnie raz`)
  }
  for (const [name, sql] of Object.entries(PRE_EXISTING)) {
    assert.ok(app.collections.get(name).indexes.includes(sql), `istniejący indeks ${name} zostaje`)
  }
  assert.equal(app.saved.length, COLLECTIONS.length, 'każda kolekcja zapisana raz')

  const afterFirst = allIndexes(app)
  up(app)
  assert.deepEqual(allIndexes(app), afterFirst, 'ponowne up nic nie zmienia')
  assert.equal(app.saved.length, COLLECTIONS.length, 'ponowne up nie zapisuje kolekcji')

  down(app)
  for (const name of EXPECTED_INDEXES) {
    assert.equal(COLLECTIONS.filter((c) => countIndex(app, c, name) > 0).length, 0, `${name} usunięty`)
  }
  for (const [name, sql] of Object.entries(PRE_EXISTING)) {
    assert.ok(app.collections.get(name).indexes.includes(sql), `down nie rusza ${name}`)
  }
})
