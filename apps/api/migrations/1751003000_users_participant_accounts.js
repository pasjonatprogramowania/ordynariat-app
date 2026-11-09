// Konta uczestników widoczne w panelu Użytkownicy (ADR-0044).
//
// ADR-0042 ukrywał rolę `user` w liście/widoku użytkowników. Po ADR-0044
// funkcja osoby to `users.role` (uczestnik / opiekun / admin), więc
// administrator pielgrzymki musi widzieć konta uczestników swojej
// pielgrzymki, żeby nadać im funkcję i zarządzać dostępem.
//
// Zmiana jest wyłącznie w regułach - zero zmian w danych.
const BEFORE = '&& is_superadmin != true && role != "user" && (assigned_pilgrimage'
const AFTER = '&& is_superadmin != true && (assigned_pilgrimage'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    users.listRule = users.listRule.replace(BEFORE, AFTER)
    users.viewRule = users.viewRule.replace(BEFORE, AFTER)
    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    users.listRule = users.listRule.replace(AFTER, BEFORE)
    users.viewRule = users.viewRule.replace(AFTER, BEFORE)
    app.save(users)
  },
)
