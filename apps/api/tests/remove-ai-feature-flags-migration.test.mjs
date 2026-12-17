// ADR-0103 (#583): migracja usuwa `asystent` i `tlumacz` z `groups.disabled_features` (up)
// i przywraca listę wartości pola (down). JSVM PocketBase odwzorowany atrapą w `node:vm`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(
  new URL('../migrations/1751010600_remove_ai_feature_flags.js', import.meta.url),
  'utf8',
)

function load() {
  let up
  let down
  vm.runInNewContext(source, {
    migrate: (u, d) => {
      up = u
      down = d
    },
  })
  return { up, down }
}

function fakeApp(groups) {
  const field = {
    name: 'disabled_features',
    values: ['asystent', 'msza', 'tlumacz', 'chat', 'nagrania', 'dysk', 'dokumenty'],
    maxSelect: 7,
  }
  const collection = { fields: { getByName: (name) => (name === field.name ? field : null) } }
  const saved = []
  const records = groups.map((g) => ({
    id: g.id,
    data: { disabled_features: [...g.disabled] },
    getStringSlice(name) {
      return [...this.data[name]]
    },
    set(name, value) {
      this.data[name] = value
    },
  }))
  return {
    field,
    saved,
    records,
    findCollectionByNameOrId: (name) => {
      assert.equal(name, 'groups')
      return collection
    },
    findAllRecords: (name) => {
      assert.equal(name, 'groups')
      return records
    },
    save: (item) => {
      if (item !== collection) {
        // Jak walidacja PocketBase: wartość spoza listy pola = błąd zapisu.
        for (const value of item.data.disabled_features) assert.ok(field.values.includes(value), value)
      }
      saved.push(item === collection ? 'collection' : item.id)
    },
  }
}

test('up: usuwa asystent i tlumacz z grup, zostawia pozostałe flagi, zawęża wartości pola', () => {
  const { up } = load()
  const app = fakeApp([
    { id: 'gA', disabled: ['asystent', 'msza', 'tlumacz'] },
    { id: 'gB', disabled: ['chat'] },
    { id: 'gC', disabled: [] },
  ])
  up(app)
  assert.deepEqual(app.records[0].data.disabled_features, ['msza'])
  assert.deepEqual(app.records[1].data.disabled_features, ['chat'])
  assert.deepEqual(app.saved, ['gA', 'collection'], 'zapis tylko zmienionej grupy, potem pola')
  assert.deepEqual([...app.field.values], ['msza', 'chat', 'nagrania', 'dysk', 'dokumenty'])
  assert.equal(app.field.maxSelect, 5)
})

test('down: przywraca pełną listę wartości pola', () => {
  const { up, down } = load()
  const app = fakeApp([{ id: 'gA', disabled: ['tlumacz'] }])
  up(app)
  down(app)
  assert.deepEqual(
    [...app.field.values],
    ['asystent', 'msza', 'tlumacz', 'chat', 'nagrania', 'dysk', 'dokumenty'],
  )
  assert.equal(app.field.maxSelect, 7)
})
