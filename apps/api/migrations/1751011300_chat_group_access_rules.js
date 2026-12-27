// Issue #921 / ADR-0104: ujednolicenie reguł dostępu dla pokojów, wiadomości
// i kolekcji powiązanych z pokojem (lista grup pokoju `groups` oraz wymóg logowania).
//
// Wszystkie gałęzie dostępu do pokoju przechodzą przez `@request.auth.id != ""`,
// a członkostwo w grupach jest sprawdzane względem relacji `groups` pokoju (oraz
// historycznego pola `group` dla starszych rekordów). Dla złączeń z `participants`
// używamy aliasu `:p` i operatora `?=` zgodnie z ADR-0068.
const STATUS =
  '(@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist")'

function roomBranches(p) {
  return (
    `(@request.auth.is_superadmin = true && ${p}room_type != "direct")` +
    ` || (${p}room_type != "direct" && ${p}groups:length = 0 && ${p}group = "" && (@collection.participants:p.pilgrimage ?= ${p}pilgrimage && @collection.participants:p.user ?= @request.auth.id && ${STATUS}))` +
    ` || (${p}room_type != "direct" && (${p}groups:length > 0 || ${p}group != "") && (((${p}groups:length > 0 && @collection.participants:p.group ?= ${p}groups.id) || (${p}group != "" && @collection.participants:p.group ?= ${p}group)) && @collection.participants:p.pilgrimage ?= ${p}pilgrimage && @collection.participants:p.user ?= @request.auth.id && ${STATUS}))` +
    ` || (${p}room_type != "direct" && (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && (${p}groups.id ?= @request.auth.guardian_group || ${p}group = @request.auth.guardian_group) && @request.auth.assigned_pilgrimage = ${p}pilgrimage))` +
    ` || (${p}room_type != "direct" && ${p}groups:length = 0 && ${p}group = "" && (@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = ${p}pilgrimage))` +
    ` || (${p}room_type != "direct" && (@request.auth.role = "admin" && ${p}pilgrimage = @request.auth.assigned_pilgrimage))` +
    ` || (${p}room_type = "direct" && ${p}dm_participants:length > 0 && ${p}dm_participants.id ?= @request.auth.id)`
  )
}

function roomRead(p) {
  return `@request.auth.id != "" && (${roomBranches(p)})`
}

// Dla wiadomości (i reakcji na wiadomości) pilnujemy też `room_type` oraz
// `dm_participants` zapisanych w samej wiadomości, aby niespójny rekord nigdy
// nie pokazał rozmowy 1-na-1 jako wpisu pokoju grupowego/pielgrzymki.
function messageRead(mp, rp) {
  const nonDirect = `${mp}room_type != "direct" && ${rp}room_type != "direct"`
  const direct = `${mp}room_type = "direct" && ${rp}room_type = "direct" && ${mp}dm_participants:length > 0 && ${mp}dm_participants.id ?= @request.auth.id && ${rp}dm_participants:length > 0 && ${rp}dm_participants.id ?= @request.auth.id`
  return (
    '@request.auth.id != "" && (' +
    `(@request.auth.is_superadmin = true && ${nonDirect})` +
    ` || (${nonDirect} && ${rp}groups:length = 0 && ${rp}group = "" && (@collection.participants:p.pilgrimage ?= ${rp}pilgrimage && @collection.participants:p.user ?= @request.auth.id && ${STATUS}))` +
    ` || (${nonDirect} && (${rp}groups:length > 0 || ${rp}group != "") && (((${rp}groups:length > 0 && @collection.participants:p.group ?= ${rp}groups.id) || (${rp}group != "" && @collection.participants:p.group ?= ${rp}group)) && @collection.participants:p.pilgrimage ?= ${rp}pilgrimage && @collection.participants:p.user ?= @request.auth.id && ${STATUS}))` +
    ` || (${nonDirect} && (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && (${rp}groups.id ?= @request.auth.guardian_group || ${rp}group = @request.auth.guardian_group) && @request.auth.assigned_pilgrimage = ${rp}pilgrimage))` +
    ` || (${nonDirect} && ${rp}groups:length = 0 && ${rp}group = "" && (@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = ${rp}pilgrimage))` +
    ` || (${nonDirect} && (@request.auth.role = "admin" && ${rp}pilgrimage = @request.auth.assigned_pilgrimage))` +
    ` || (${direct})` +
    ')'
  )
}

const PIN_MANAGE =
  '@request.auth.id != "" && (author = @request.auth.id' +
  ' || (room.room_type != "direct" && @request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage)' +
  ' || (room.room_type != "direct" && @request.auth.is_superadmin = true)' +
  ' || (room.room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && (room.groups.id ?= @request.auth.guardian_group || room.group = @request.auth.guardian_group) && @request.auth.assigned_pilgrimage = room.pilgrimage))'

const ATTENDANCE_CHECK_READ = `@request.auth.id != "" && (created_by = @request.auth.id || ${roomBranches('room.')})`

const ATTENDANCE_ENTRY_READ =
  '@request.auth.id != "" && (' +
  '@request.auth.is_superadmin = true' +
  ' || user = @request.auth.id' +
  ' || check.created_by = @request.auth.id' +
  ' || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage)' +
  ' || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.pilgrimage = @request.auth.assigned_pilgrimage && (room.groups.id ?= @request.auth.guardian_group || room.group = @request.auth.guardian_group))' +
  ')'

const ATTENDANCE_TOKEN_READ =
  '@request.auth.id != "" && (' +
  '@request.auth.is_superadmin = true' +
  ' || check.created_by = @request.auth.id' +
  ' || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage)' +
  ' || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.pilgrimage = @request.auth.assigned_pilgrimage && (room.groups.id ?= @request.auth.guardian_group || room.group = @request.auth.guardian_group))' +
  ')'

function oldFlatRead(p, withAuthGuard, withLengthGuard) {
  const core =
    `(@request.auth.is_superadmin = true && ${p}room_type != "direct")` +
    ` || (${p}room_type != "direct" && ${p}group = "" && @collection.participants.pilgrimage ?= ${p}pilgrimage && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist"))` +
    ` || (${p}room_type != "direct" && ${p}group != "" && @collection.participants.group ?= ${p}group && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist"))` +
    ` || (${p}room_type != "direct" && (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && ${p}group != "" && @request.auth.guardian_group = ${p}group && @request.auth.assigned_pilgrimage = ${p}pilgrimage))` +
    ` || (${p}room_type != "direct" && ${p}group = "" && (@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = ${p}pilgrimage))` +
    ` || (${p}room_type != "direct" && (@request.auth.role = "admin" && ${p}pilgrimage = @request.auth.assigned_pilgrimage))` +
    ` || (${p}room_type = "direct" && ${withLengthGuard ? `${p}dm_participants:length > 0 && ` : ''}${p}dm_participants.id ?= @request.auth.id)`
  return withAuthGuard ? `@request.auth.id != "" && (${core})` : core
}

function setRules(app, name, rules) {
  const col = app.findCollectionByNameOrId(name)
  for (const [k, v] of Object.entries(rules)) {
    col[k] = v
  }
  app.save(col)
}

migrate(
  (app) => {
    setRules(app, 'chat_rooms', { listRule: roomRead(''), viewRule: roomRead('') })
    setRules(app, 'chat_messages', {
      listRule: messageRead('', 'room.'),
      viewRule: messageRead('', 'room.'),
    })
    setRules(app, 'chat_polls', { listRule: roomRead('room.'), viewRule: roomRead('room.') })
    setRules(app, 'chat_poll_votes', { listRule: roomRead('poll.room.'), viewRule: roomRead('poll.room.') })
    setRules(app, 'chat_reactions', {
      listRule: messageRead('message.', 'message.room.'),
      viewRule: messageRead('message.', 'message.room.'),
    })
    setRules(app, 'chat_pins', {
      listRule: roomRead('room.'),
      viewRule: roomRead('room.'),
      updateRule: PIN_MANAGE,
      deleteRule: PIN_MANAGE,
    })
    setRules(app, 'chat_mention_groups', { listRule: roomRead('room.'), viewRule: roomRead('room.') })
    setRules(app, 'chat_attendance_checks', {
      listRule: ATTENDANCE_CHECK_READ,
      viewRule: ATTENDANCE_CHECK_READ,
    })
    setRules(app, 'chat_attendance_entries', {
      listRule: ATTENDANCE_ENTRY_READ,
      viewRule: ATTENDANCE_ENTRY_READ,
    })
    setRules(app, 'chat_attendance_tokens', {
      listRule: ATTENDANCE_TOKEN_READ,
      viewRule: ATTENDANCE_TOKEN_READ,
    })
    setRules(app, 'chat_room_prefs', {
      listRule: '@request.auth.id != "" && user = @request.auth.id',
      viewRule: '@request.auth.id != "" && user = @request.auth.id',
      updateRule: '@request.auth.id != "" && user = @request.auth.id',
      deleteRule: '@request.auth.id != "" && (user = @request.auth.id || @request.auth.is_superadmin = true)',
    })
  },
  (app) => {
    const oldRooms =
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

    setRules(app, 'chat_rooms', { listRule: oldRooms, viewRule: oldRooms })
    setRules(app, 'chat_messages', {
      listRule: oldFlatRead('', true, true),
      viewRule: oldFlatRead('', true, true),
    })
    setRules(app, 'chat_polls', {
      listRule: oldFlatRead('room.', false, false),
      viewRule: oldFlatRead('room.', false, false),
    })
    setRules(app, 'chat_poll_votes', {
      listRule: oldFlatRead('poll.room.', false, false),
      viewRule: oldFlatRead('poll.room.', false, false),
    })
    setRules(app, 'chat_reactions', {
      listRule:
        '(@request.auth.is_superadmin = true && message.room_type != "direct") || (message.room_type != "direct" && message.group = "" && @collection.participants.pilgrimage ?= message.pilgrimage && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")) || (message.room_type != "direct" && message.group != "" && @collection.participants.group ?= message.group && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")) || (message.room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && message.group != "" && @request.auth.guardian_group = message.group && @request.auth.assigned_pilgrimage = message.pilgrimage) || (message.room_type != "direct" && @request.auth.role = "opiekun" && message.group = "" && @request.auth.assigned_pilgrimage = message.pilgrimage) || (message.room_type != "direct" && @request.auth.role = "admin" && message.pilgrimage = @request.auth.assigned_pilgrimage) || (message.room_type = "direct" && message.dm_participants.id ?= @request.auth.id)',
      viewRule:
        '(@request.auth.is_superadmin = true && message.room_type != "direct") || (message.room_type != "direct" && message.group = "" && @collection.participants.pilgrimage ?= message.pilgrimage && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")) || (message.room_type != "direct" && message.group != "" && @collection.participants.group ?= message.group && @collection.participants.user ?= @request.auth.id && (@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")) || (message.room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && message.group != "" && @request.auth.guardian_group = message.group && @request.auth.assigned_pilgrimage = message.pilgrimage) || (message.room_type != "direct" && @request.auth.role = "opiekun" && message.group = "" && @request.auth.assigned_pilgrimage = message.pilgrimage) || (message.room_type != "direct" && @request.auth.role = "admin" && message.pilgrimage = @request.auth.assigned_pilgrimage) || (message.room_type = "direct" && message.dm_participants.id ?= @request.auth.id)',
    })
    setRules(app, 'chat_pins', {
      listRule: oldFlatRead('', false, false),
      viewRule: oldFlatRead('', false, false),
      updateRule:
        'author = @request.auth.id || (room_type != "direct" && @request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (room_type != "direct" && @request.auth.is_superadmin = true) || (room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group = @request.auth.guardian_group && @request.auth.assigned_pilgrimage = pilgrimage)',
      deleteRule:
        'author = @request.auth.id || (room_type != "direct" && @request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group = @request.auth.guardian_group && @request.auth.assigned_pilgrimage = pilgrimage) || (room_type != "direct" && @request.auth.is_superadmin = true)',
    })
    setRules(app, 'chat_mention_groups', {
      listRule: oldFlatRead('room.', false, false),
      viewRule: oldFlatRead('room.', false, false),
    })
    setRules(app, 'chat_attendance_checks', {
      listRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || created_by = @request.auth.id || (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (@collection.participants.pilgrimage ?= pilgrimage && @collection.participants.user ?= @request.auth.id)) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && pilgrimage = @request.auth.assigned_pilgrimage && (room.group = @request.auth.guardian_group || room.group = ""))',
      viewRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || created_by = @request.auth.id || (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (@collection.participants.pilgrimage ?= pilgrimage && @collection.participants.user ?= @request.auth.id)) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && pilgrimage = @request.auth.assigned_pilgrimage && (room.group = @request.auth.guardian_group || room.group = ""))',
    })
    setRules(app, 'chat_attendance_entries', {
      listRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || user = @request.auth.id || check.created_by = @request.auth.id || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage)) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group)',
      viewRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || user = @request.auth.id || check.created_by = @request.auth.id || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage)) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group)',
    })
    setRules(app, 'chat_attendance_tokens', {
      listRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || check.created_by = @request.auth.id || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group))',
      viewRule:
        '@request.auth.id != "" && (@request.auth.is_superadmin = true || check.created_by = @request.auth.id || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group))',
    })
    setRules(app, 'chat_room_prefs', {
      listRule: 'user = @request.auth.id',
      viewRule: 'user = @request.auth.id',
      updateRule: 'user = @request.auth.id',
      deleteRule: 'user = @request.auth.id || @request.auth.is_superadmin = true',
    })
  },
)
