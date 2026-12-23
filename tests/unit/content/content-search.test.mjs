// Hak liczy to samo co import treści (ADR-0023 pkt 5, #802).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { searchText } from '../../../apps/api/content/import.mjs'

const { contentFields } = createRequire(import.meta.url)('../../../apps/api/hooks/lib/contentSearch.js')

/** Rekord PocketBase: pola JSON przychodzą z `getString` jako tekst. */
const recordOf = (fields) => ({
  getString: (name) =>
    typeof fields[name] === 'object' ? JSON.stringify(fields[name]) : String(fields[name] ?? ''),
})

test('content-search: hak i import dają ten sam tekst', () => {
  const items = [
    {
      item_type: 'song',
      title: 'Źródło w Dolinie',
      category: 'Święci',
      tags: ['Łąka', 'test'],
      lines: [{ text: 'Zażółć  gęślą jaźń,', chords: 'D' }, { text: '' }, { text: 'idziemy ŁĄKĄ' }],
    },
    { item_type: 'song', title: 'Bez tagów', lines: [{ text: 'Jeden wers' }] },
    { item_type: 'prayer', title: 'Poranna', category: 'Inne', body: 'Cicha\n\nłąka  o świcie' },
    { item_type: 'prayer', title: 'Pusta' },
  ]
  for (const item of items) assert.equal(contentFields(recordOf(item)).search_text, searchText(item))
  assert.equal(
    contentFields(recordOf(items[0])).search_text,
    'zrodlo w dolinie swieci laka test zazolc gesla jazn, idziemy laka',
  )
})

test('content-search: długość to sama treść', () => {
  assert.equal(
    contentFields(recordOf({ title: 'T', lines: [{ text: 'abc' }, { text: 'de' }] })).content_length,
    5,
  )
  assert.equal(contentFields(recordOf({ title: 'T', body: 'abcd' })).content_length, 4)
})

test('content-search: zły JSON i za długi tekst nie blokują zapisu', () => {
  assert.deepEqual(contentFields(recordOf({ title: 'Tytuł', tags: '{', lines: 'null' })), {
    search_text: 'tytul',
    content_length: 0,
  })
  assert.equal(contentFields(recordOf({ title: 'T', lines: [null, 'x', { text: 5 }] })).search_text, 't')
  assert.equal(contentFields(recordOf({ body: 'a'.repeat(60000) })).search_text.length, 50000)
})
