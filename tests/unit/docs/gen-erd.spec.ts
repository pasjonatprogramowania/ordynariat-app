// Testy generatora ERD z migracji (N-04). Fixture'y w mkdtempSync,
// zero zależności od Dockera — czyste parsowanie tekstowe.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { generate, parseMigrations, renderErd, retentionFor } from '../../../scripts/gen-erd.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..', '..')
const REAL_MIGRATIONS = join(ROOT, 'apps', 'api', 'migrations')
const REAL_DOC = join(ROOT, 'docs', 'architecture', 'model-danych.md')

function fixtureDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'gen-erd-'))
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content)
  }
  return dir
}

function docWithBlock(block = 'stare') {
  const dir = mkdtempSync(join(tmpdir(), 'gen-erd-doc-'))
  const file = join(dir, 'model.md')
  writeFileSync(file, `# Model\n\n<!-- ERD:START -->\n${block}\n<!-- ERD:END -->\n`)
  return file
}

const BASE_FIXTURE = {
  '1751000000_base.js': `migrate((app) => {
  const pilgrimages = new Collection({ type: 'base', name: 'pilgrimages' })
  pilgrimages.fields.add(new TextField({ name: 'name', required: true, max: 200 }))
  withTimestamps(pilgrimages)
  app.save(pilgrimages)
  const groups = new Collection({ type: 'base', name: 'groups' })
  groups.fields.add(new TextField({ name: 'name', required: true, max: 120 }))
  app.save(groups)
})`,
  '1751000100_rel.js': `migrate((app) => {
  const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
  const groups = app.findCollectionByNameOrId('groups')
  const users = app.findCollectionByNameOrId('users')
  const participants = new Collection({ type: 'base', name: 'participants' })
  participants.fields.add(new RelationField({ name: 'pilgrimage', required: true, maxSelect: 1, collectionId: pilgrimages.id }))
  participants.fields.add(new RelationField({ name: 'group', required: false, maxSelect: 1, collectionId: groups.id }))
  participants.fields.add(new EmailField({ name: 'email', required: true }))
  withTimestamps(participants)
  app.save(participants)
  users.fields.add(new TextField({ name: 'phone', required: false, max: 40 }))
})`,
  '1751000200_multi.js': `migrate((app) => {
  const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
  const groups = app.findCollectionByNameOrId('groups')
  const events = new Collection({ type: 'base', name: 'events' })
  events.fields.add(new RelationField({ name: 'pilgrimage', required: true, maxSelect: 1, collectionId: pilgrimages.id }))
  events.fields.add(new RelationField({ name: 'groups', required: false, maxSelect: 12, collectionId: groups.id }))
  app.save(events)
})`,
}

describe('gen-erd', () => {
  it('(a) relacja multi daje `}o--o{`, pojedyncza `||--o{`', () => {
    const dir = fixtureDir(BASE_FIXTURE)
    const block = renderErd(parseMigrations(dir))
    expect(block).toMatch('groups }o--o{ events : groups')
    expect(block).toMatch('pilgrimages ||--o{ participants : pilgrimage')
  })

  it('(i) retencja danych osobowych: end_date + 14 dni, logi 14 dni (ADR-0085)', () => {
    expect(retentionFor('participants', 'pesel')).toContain('`end_date` + 14 dni')
    expect(retentionFor('access_logs', 'user')).toBe('14 dni')
    expect(retentionFor('email_messages', 'to')).toBe('14 dni')
    expect(retentionFor('participants', 'status')).toBe('brak danych osobowych')
  })

  it('(j) usunięcie kolekcji i pola w sekcji up znika z ERD, down tego nie cofa', () => {
    const dir = fixtureDir({
      ...BASE_FIXTURE,
      '1751000300_drop.js': `migrate((app) => {
  const events = app.findCollectionByNameOrId('events')
  app.delete(events)
  const participants = app.findCollectionByNameOrId('participants')
  participants.fields.removeByName('email')
  app.save(participants)
}, (app) => {
  const events = new Collection({ type: 'base', name: 'events' })
  app.save(events)
  const participants = app.findCollectionByNameOrId('participants')
  participants.fields.add(new EmailField({ name: 'email', required: false }))
  app.save(participants)
})`,
    })
    const block = renderErd(parseMigrations(dir))
    expect(block).not.toMatch('events {')
    expect(block).not.toMatch('participants.email')
    expect(block).toMatch('participants.pilgrimage')
  })

  it('(b) pole email jest oznaczone jako dane osobowe', () => {
    const dir = fixtureDir(BASE_FIXTURE)
    const block = renderErd(parseMigrations(dir))
    expect(block).toMatch(/\|\s*participants\.email\s*\|\s*email\s*\|\s*tak\s*\|/)
    expect(block).toMatch(/\|\s*participants\.group\s*\|\s*relation\s*\|\s*nie\s*\|/)
  })

  it('(c) kolekcje systemowe _otps i _superusers są oznaczone', () => {
    const dir = fixtureDir(BASE_FIXTURE)
    const block = renderErd(parseMigrations(dir))
    expect(block).toContain('_otps')
    expect(block).toContain('_superusers')
    expect(block.toLowerCase()).toMatch('systemowa')
  })

  it('(d) relacja do nieistniejącej kolekcji → kod 1', () => {
    const dir = fixtureDir({
      '1751000000_bad.js': `migrate((app) => {
  const duchy = new Collection({ type: 'base', name: 'duchy' })
  duchy.fields.add(new RelationField({ name: 'capitol', required: true, maxSelect: 1, collectionId: nieistnieje.id }))
  app.save(duchy)
})`,
    })
    expect(() => parseMigrations(dir)).toThrow(/nieznan/)
    const doc = docWithBlock()
    const result = generate({ migrationsDir: dir, documentFile: doc, stdout: true })
    expect(result.code).toBe(1)
  })

  it('(e) deterministyczność: dwa uruchomienia identyczne', () => {
    const dir = fixtureDir(BASE_FIXTURE)
    const first = renderErd(parseMigrations(dir))
    const second = renderErd(parseMigrations(dir))
    expect(second).toBe(first)
    const realFirst = renderErd(parseMigrations(REAL_MIGRATIONS))
    const realSecond = renderErd(parseMigrations(REAL_MIGRATIONS))
    expect(realSecond).toBe(realFirst)
  })

  it('(f) --check wykrywa ręczną zmianę w bloku', () => {
    const dir = fixtureDir(BASE_FIXTURE)
    const doc = docWithBlock()
    const written = generate({ migrationsDir: dir, documentFile: doc })
    expect(written.code).toBe(0)
    const clean = generate({ migrationsDir: dir, documentFile: doc, check: true })
    expect(clean.code).toBe(0)
    const tampered = readFileSync(doc, 'utf8').replace('participants.email', 'participants.EMAIL_RĘCZNIE')
    writeFileSync(doc, tampered)
    const dirty = generate({ migrationsDir: dir, documentFile: doc, check: true })
    expect(dirty.code).toBe(1)
    expect(dirty.message).toMatch('rozjechały')
  })

  it('(g) prawdziwe migracje: ERD zawiera participants → pilgrimages i participants → groups', () => {
    const block = renderErd(parseMigrations(REAL_MIGRATIONS))
    expect(block).toMatch('pilgrimages ||--o{ participants : pilgrimage')
    expect(block).toMatch('groups ||--o{ participants : group')
    const rowCount = block.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Pole')).length
    expect(rowCount).toBeGreaterThanOrEqual(20)
  })

  it('(h) prawdziwy dokument: --check przechodzi po regeneracji', () => {
    const text = readFileSync(REAL_DOC, 'utf8')
    expect(text).toContain('<!-- ERD:START -->')
    expect(text).toContain('<!-- ERD:END -->')
    const result = generate({ migrationsDir: REAL_MIGRATIONS, documentFile: REAL_DOC, check: true })
    expect(result.code).toBe(0)
  })
})
