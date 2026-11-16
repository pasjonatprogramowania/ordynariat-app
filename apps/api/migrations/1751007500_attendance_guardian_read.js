// Audyt 2026-11 (Z-24): domkniecie dostepu opiekuna do obecnosci i porzadki.
//
// 1. `chat_attendance_checks`/`chat_attendance_entries` - opiekun czyta
//    sprawdzenia i wpisy SWOJEJ grupy (albo pokoju ogolnego pielgrzymki).
//    Bez tego opiekun nie dostawal zdarzen realtime ani surowego API -
//    widzial obecnosc tylko przez endpoint hooka.
// 2. `chat_attendance_entries.room` - relacja do pokoju (backfill z checka),
//    zeby regula opiekuna mogla filtrowac jedno-hop `room.group` (PB 0.40
//    nie wspiera multi-hop `check.room.group` w regule).
// 3. Regeneracja tokenow QR przez `app.newId()` (crypto) - backfill migracji
//    1751007000 uzywaj Math.random(); wydrukowane w tym okresie kody sa
//    uniewazniane (srodowisko deweloperskie).
const GUARDIAN_CHECK =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && pilgrimage = @request.auth.assigned_pilgrimage && (room.group = @request.auth.guardian_group || room.group = ""))'
const GUARDIAN_ENTRY =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group)'

migrate(
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    if (checks.listRule.indexOf('opiekun') === -1) {
      checks.listRule = `${checks.listRule} || ${GUARDIAN_CHECK}`
    }
    if (checks.viewRule.indexOf('opiekun') === -1) {
      checks.viewRule = `${checks.viewRule} || ${GUARDIAN_CHECK}`
    }
    app.save(checks)

    const entries = app.findCollectionByNameOrId('chat_attendance_entries')
    if (!entries.fields.getByName('room')) {
      const rooms = app.findCollectionByNameOrId('chat_rooms')
      entries.fields.add(
        new RelationField({
          name: 'room',
          required: true,
          minSelect: 1,
          maxSelect: 1,
          cascadeDelete: true,
          collectionId: rooms.id,
        }),
      )
    }
    if (entries.listRule.indexOf('opiekun') === -1) {
      entries.listRule = `${entries.listRule} || ${GUARDIAN_ENTRY}`
    }
    if (entries.viewRule.indexOf('opiekun') === -1) {
      entries.viewRule = `${entries.viewRule} || ${GUARDIAN_ENTRY}`
    }
    app.save(entries)

    // Backfill: entry.room = check.room (wymagane, zeby regula dzialala).
    const entryRows = app.findRecordsByFilter('chat_attendance_entries', '', '', 0, 0)
    for (const row of entryRows) {
      if (String(row.get('room') || '') !== '') continue
      try {
        const check = app.findRecordById('chat_attendance_checks', String(row.get('check') || ''))
        row.set('room', String(check.get('room') || ''))
        app.save(row)
      } catch {
        /* check usuniety - wpis pozostaje bez pokoju, reguła go nie puszcz */
      }
    }

    // Regeneracja tokenow: $security zamiast Math.random (uniewaznia stare kody).
    const randomToken = () => $security.randomString(24)
    const tokenRows = app.findRecordsByFilter('chat_attendance_tokens', '', '', 0, 0)
    for (const row of tokenRows) {
      row.set('token', randomToken())
      app.save(row)
    }
    // Checki bez tokenu (np. z okresu przed 1751007000) dostaja token.
    const checkRows = app.findRecordsByFilter('chat_attendance_checks', '', '', 0, 0)
    const tokenCol = app.findCollectionByNameOrId('chat_attendance_tokens')
    for (const row of checkRows) {
      const existing = app.findRecordsByFilter('chat_attendance_tokens', 'check = {:cid}', '', 1, 0, {
        cid: String(row.id),
      })
      if (existing && existing.length) continue
      app.save(
        new Record(tokenCol, {
          check: String(row.id),
          room: String(row.get('room') || ''),
          created_by: String(row.get('created_by') || ''),
          token: randomToken(),
        }),
      )
    }
  },
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    checks.listRule = checks.listRule.split(` || ${GUARDIAN_CHECK}`).join('')
    checks.viewRule = checks.viewRule.split(` || ${GUARDIAN_CHECK}`).join('')
    app.save(checks)

    const entries = app.findCollectionByNameOrId('chat_attendance_entries')
    entries.listRule = entries.listRule.split(` || ${GUARDIAN_ENTRY}`).join('')
    entries.viewRule = entries.viewRule.split(` || ${GUARDIAN_ENTRY}`).join('')
    const roomField = entries.fields.getByName('room')
    if (roomField) entries.fields.removeById(roomField.id)
    app.save(entries)
  },
)
