// H-01 (obecnosc QR): zapis obecnosci wylacznie po stronie serwera.
//
// Wczesniej `chat_attendance_entries.createRule/updateRule` = `user = @request.auth.id`,
// wiec uczestnik mogl PATCH-em ustawic sobie `status: "present"` bez skanu kodu -
// dowod, ktory mial byc calym sensem funkcji, znikal. Sprawdzenia tez mialy
// `createRule = @request.auth.id != ""`, wiec kazdy mogl dopisac check poza hookiem
// (bez pytania o pokoj, sztab i liste osob).
//
// Po zmianie klient nie zapisuje tych kolekcji w ogole; jedyna droga to
//   POST /api/ordynariat/chat/attendance              (sztab, guard w hooku)
//   POST /api/ordynariat/chat/attendance/{id}/confirm  (uczestnik, token QR)
// Oba endpointy dzialaja jako superuser, wiec null w regulach ich nie blokuje.
const ENTRY_WRITE_BEFORE = 'user = @request.auth.id'
const CHECK_CREATE_BEFORE = '@request.auth.id != ""'

migrate(
  (app) => {
    const entries = app.findCollectionByNameOrId('chat_attendance_entries')
    entries.createRule = null
    entries.updateRule = null
    entries.deleteRule = null
    app.save(entries)

    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    checks.createRule = null
    checks.updateRule = null
    checks.deleteRule = null
    app.save(checks)
  },
  (app) => {
    const entries = app.findCollectionByNameOrId('chat_attendance_entries')
    entries.createRule = ENTRY_WRITE_BEFORE
    entries.updateRule = ENTRY_WRITE_BEFORE
    entries.deleteRule = null
    app.save(entries)

    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    checks.createRule = CHECK_CREATE_BEFORE
    checks.updateRule = null
    checks.deleteRule = null
    app.save(checks)
  },
)
