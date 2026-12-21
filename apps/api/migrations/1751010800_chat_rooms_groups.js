// Issue #582 / ADR-0104: czat per grupa.
//
// `chat_rooms.groups` (relacja multi do `groups`), puste = pokój całej
// pielgrzymki. Stare pole `group` zostaje (kompatybilność wsteczna) i jest
// uzupełniane przez `groups` w backfillu. Zawężenie jest w regułach
// list/view, bo ukrycie w UI nie odbiera danych z API.
//
// Warunki dla pielgrzyma używają `?=` z aliasem `:p` (ten sam wiersz
// `participants`), bo PocketBase 0.40.5 zwykłe `=`/`!=` na złączeniu
// `@collection` kompiluje do `NOT EXISTS` po wszystkich wierszach tabeli
// (ADR-0068).
const GROUP_ROOM_INDEX =
  "CREATE UNIQUE INDEX `idx_chat_rooms_group_room` ON `chat_rooms` (`pilgrimage`, `group`) WHERE `room_type` = 'group'"

const STATUS =
  '(@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist")'

const ROOM_READ =
  '(@request.auth.is_superadmin = true && room_type != "direct")' +
  ' || (room_type != "direct" && groups:length = 0 && group = "" && (@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.user ?= @request.auth.id && ' +
  STATUS +
  '))' +
  ' || (room_type != "direct" && (groups:length > 0 || group != "") && ((@collection.participants:p.group ?= groups.id || @collection.participants:p.group ?= group) && @collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.user ?= @request.auth.id && ' +
  STATUS +
  '))' +
  ' || (room_type != "direct" && (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && (groups.id ?= @request.auth.guardian_group || group = @request.auth.guardian_group) && @request.auth.assigned_pilgrimage = pilgrimage))' +
  ' || (room_type != "direct" && groups:length = 0 && group = "" && (@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = pilgrimage))' +
  ' || (room_type != "direct" && (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage))' +
  ' || (room_type = "direct" && dm_participants.id ?= @request.auth.id)'

// Reguła sprzed tej migracji - `down` musi przywrócić dokładnie ją.
const OLD_ROOM_READ =
  '(@request.auth.is_superadmin = true && room_type != "direct")' +
  ' || (room_type != "direct" && group = "" && (@collection.participants.pilgrimage ?= pilgrimage && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")))' +
  ' || (room_type != "direct" && group != "" && (@collection.participants.group ?= group && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")))' +
  ' || (room_type != "direct" && (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group != "" && @request.auth.guardian_group = group && @request.auth.assigned_pilgrimage = pilgrimage))' +
  ' || (room_type != "direct" && group = "" && (@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = pilgrimage))' +
  ' || (room_type != "direct" && (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage))' +
  ' || (room_type = "direct" && dm_participants.id ?= @request.auth.id)'

migrate(
  (app) => {
    const rooms = app.findCollectionByNameOrId('chat_rooms')
    const groups = app.findCollectionByNameOrId('groups')
    if (rooms.fields.fieldNames().indexOf('groups') === -1) {
      rooms.fields.add(
        new RelationField({
          name: 'groups',
          required: false,
          minSelect: 0,
          maxSelect: 50,
          cascadeDelete: false,
          collectionId: groups.id,
        }),
      )
    }
    // Pokój wielogrupowy ma `group = ''`, więc unikalny indeks
    // (pilgrimage, group) blokowałby drugi taki pokój w pielgrzymce.
    rooms.indexes = rooms.indexes.filter((idx) => String(idx).indexOf('idx_chat_rooms_group_room') === -1)
    rooms.listRule = ROOM_READ
    rooms.viewRule = ROOM_READ
    app.save(rooms)

    // Backfill: dotychczasowy pokój grupy dostaje swoją grupę w `groups`.
    for (const rec of app.findAllRecords('chat_rooms')) {
      const groupId = String(rec.get('group') || '')
      if (!groupId) continue
      const current = rec.get('groups')
      const isEmpty = !current || (Array.isArray(current) ? current.length === 0 : String(current) === '')
      if (isEmpty) {
        rec.set('groups', [groupId])
        app.save(rec)
      }
    }
  },
  (app) => {
    const rooms = app.findCollectionByNameOrId('chat_rooms')
    rooms.listRule = OLD_ROOM_READ
    rooms.viewRule = OLD_ROOM_READ
    if (rooms.indexes.indexOf(GROUP_ROOM_INDEX) === -1) rooms.indexes.push(GROUP_ROOM_INDEX)
    if (rooms.fields.fieldNames().indexOf('groups') !== -1) {
      rooms.fields.removeByName('groups')
    }
    app.save(rooms)
  },
)
