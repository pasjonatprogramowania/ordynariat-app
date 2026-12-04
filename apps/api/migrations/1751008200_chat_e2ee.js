// ADR-0060: szyfrowanie end-to-end wiadomości czatu.
// Serwer przechowuje wyłącznie klucze PUBLICZNE, zaszyfrowaną kopię klucza prywatnego
// (blob, nieczytelny bez kodu odzyskiwania), opakowane klucze pokoju i szyfrogram.
// Migracja jest odwracalna: `down` usuwa tylko nowe kolekcje i pola; dane jawne zostają.
//
// UWAGA (PB 0.40.5): puste `@request.auth.id` pasuje do `?=` na pustej relacji,
// dlatego każda reguła zaczyna się od `@request.auth.id != ""`.

const AUTH = '@request.auth.id != ""'
const OWN = `${AUTH} && user = @request.auth.id`

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const rooms = app.findCollectionByNameOrId('chat_rooms')

    // --- klucz publiczny użytkownika (nie jest sekretem) ---------------------
    const userKeys = new Collection({
      type: 'base',
      name: 'chat_user_keys',
      listRule: AUTH,
      viewRule: AUTH,
      createRule: `${AUTH} && @request.body.user = @request.auth.id`,
      updateRule: `${OWN} && @request.body.user:isset = false`,
      deleteRule: OWN,
    })
    userKeys.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    userKeys.fields.add(new TextField({ name: 'public_key', required: true, max: 200 }))
    withTimestamps(userKeys)
    userKeys.indexes = ['CREATE UNIQUE INDEX `idx_chat_user_keys_user` ON `chat_user_keys` (`user`)']
    app.save(userKeys)

    // --- kopia klucza prywatnego chroniona kodem odzyskiwania (tylko właściciel) ---
    const backups = new Collection({
      type: 'base',
      name: 'chat_key_backups',
      listRule: OWN,
      viewRule: OWN,
      createRule: `${AUTH} && @request.body.user = @request.auth.id`,
      updateRule: `${OWN} && @request.body.user:isset = false`,
      deleteRule: OWN,
    })
    backups.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    backups.fields.add(new TextField({ name: 'blob', required: true, max: 4000 }))
    withTimestamps(backups)
    backups.indexes = ['CREATE UNIQUE INDEX `idx_chat_key_backups_user` ON `chat_key_backups` (`user`)']
    app.save(backups)

    // --- klucz pokoju opakowany dla jednego członka (zapis walidowany hookiem) ----
    const roomKeys = new Collection({
      type: 'base',
      name: 'chat_room_keys',
      listRule: OWN,
      viewRule: OWN,
      createRule: AUTH,
      updateRule: null,
      // Własną kopię można usunąć (reset tożsamości po utracie kodu): inni członkowie
      // opakują wtedy klucz ponownie nowym kluczem publicznym.
      deleteRule: OWN,
    })
    roomKeys.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: rooms.id,
      }),
    )
    roomKeys.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    roomKeys.fields.add(new NumberField({ name: 'key_version', required: true, min: 1, onlyInt: true }))
    roomKeys.fields.add(new TextField({ name: 'wrapped_key', required: true, max: 1000 }))
    // Tekst, nie relacja: usunięcie konta twórcy nie może blokować się na wierszach kluczy.
    roomKeys.fields.add(new TextField({ name: 'created_by', required: false, max: 32 }))
    roomKeys.fields.add(new BoolField({ name: 'epoch_root', required: false }))
    withTimestamps(roomKeys)
    roomKeys.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_room_keys_unique` ON `chat_room_keys` (`room`, `user`, `key_version`)',
      // Dokładnie jeden korzeń epoki na (pokój, wersja) — wyścig rozstrzyga baza, nie hook.
      'CREATE UNIQUE INDEX `idx_chat_room_keys_root` ON `chat_room_keys` (`room`, `key_version`) WHERE `epoch_root` = 1',
    ]
    app.save(roomKeys)

    // --- szyfrogram w wiadomościach -------------------------------------------
    const messages = app.findCollectionByNameOrId('chat_messages')
    messages.fields.add(new TextField({ name: 'ciphertext', required: false, max: 24000 }))
    messages.fields.add(new TextField({ name: 'iv', required: false, max: 64 }))
    messages.fields.add(new NumberField({ name: 'key_version', required: false, min: 0, onlyInt: true }))
    app.save(messages)
  },
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    messages.fields.removeByName('ciphertext')
    messages.fields.removeByName('iv')
    messages.fields.removeByName('key_version')
    app.save(messages)
    for (const name of ['chat_room_keys', 'chat_key_backups', 'chat_user_keys']) {
      app.delete(app.findCollectionByNameOrId(name))
    }
  },
)
