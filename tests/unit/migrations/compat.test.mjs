// Testy kontroli kompatybilności migracji (D-11, D-14).
// Zakładany kształt wejścia: tablica { file, content } — nazwa pliku migracji
// i jej treść. Wynik: lista naruszeń (długość 0 = zgodne wstecz).
// Jeśli implementacja w scripts/check-migration-compat.mjs przyjmie inny kształt,
// dostosuj wywołania po przeczytaniu pliku — bez osłabiania asercji.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeMigrations } from '../../../scripts/check-migration-compat.mjs'

const migracja = (file, content) => ({ file, content })

const DODANIE_POLA = migracja(
  '1759000001_dodaj_nickname.js',
  `migrate((app) => {
    const users = app.findCollectionByNameOrId('users')
    users.fields.add(new TextField({ name: 'nickname', required: false }))
    return app.save(users)
  })`,
)

test('usunięcie pola dodanego wcześniej to 1 naruszenie', () => {
  const usuniecie = migracja(
    '1759000002_usun_nickname.js',
    `migrate((app) => {
      const users = app.findCollectionByNameOrId('users')
      users.fields.removeByName('nickname')
      return app.save(users)
    })`,
  )
  const naruszenia = analyzeMigrations([DODANIE_POLA, usuniecie])
  assert.equal(naruszenia.length, 1)
})

test('dodanie nowego pola to 0 naruszeń', () => {
  const naruszenia = analyzeMigrations([DODANIE_POLA])
  assert.deepEqual(naruszenia, [])
})

test('zmiana typu pola to naruszenie', () => {
  const zmianaTypu = migracja(
    '1759000003_zmien_wiek.js',
    `migrate((app) => {
      const users = app.findCollectionByNameOrId('users')
      users.fields.removeByName('wiek')
      users.fields.add(new TextField({ name: 'wiek', required: false }))
      return app.save(users)
    })`,
  )
  const dodanieWieku = migracja(
    '1759000001_dodaj_wiek.js',
    `migrate((app) => {
      const users = app.findCollectionByNameOrId('users')
      users.fields.add(new NumberField({ name: 'wiek', required: false }))
      return app.save(users)
    })`,
  )
  const naruszenia = analyzeMigrations([dodanieWieku, zmianaTypu])
  assert.ok(naruszenia.length > 0, 'zmiana typu pola number -> text ma być naruszeniem')
})

test('kolekcja bez zmian to 0 naruszeń', () => {
  const bezZmian = migracja(
    '1759000004_bez_zmian.js',
    `migrate((app) => {
      // tylko odczyt schematu, bez modyfikacji pól
      const songs = app.findCollectionByNameOrId('songs')
      return app.save(songs)
    })`,
  )
  const naruszenia = analyzeMigrations([bezZmian])
  assert.deepEqual(naruszenia, [])
})
