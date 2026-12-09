// Opiekun grupy czyta książkę kontaktów swojej pielgrzymki (ADR-0072, uzupełnia
// ADR-0028 i ADR-0042).
//
// `people` jest zakresowane pielgrzymką (pole `pilgrimage`, ADR-0026) i nie ma
// podziału na grupy, więc opiekun dostaje ten sam odczyt co pielgrzym przypisany
// do pielgrzymki. Zapis (create/update/delete) bez zmian: tylko administracja
// właściwej pielgrzymki i superadministrator. Migracja tylko dopisuje klauzulę
// do istniejących reguł; `down` ją usuwa.
const GUARDIAN_PEOPLE_READ =
  '(@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage)'

migrate(
  (app) => {
    const people = app.findCollectionByNameOrId('people')
    if (people.listRule.indexOf('"opiekun"') === -1) {
      people.listRule = `${people.listRule} || ${GUARDIAN_PEOPLE_READ}`
    }
    if (people.viewRule.indexOf('"opiekun"') === -1) {
      people.viewRule = `${people.viewRule} || ${GUARDIAN_PEOPLE_READ}`
    }
    app.save(people)
  },
  (app) => {
    const people = app.findCollectionByNameOrId('people')
    people.listRule = people.listRule.replace(` || ${GUARDIAN_PEOPLE_READ}`, '')
    people.viewRule = people.viewRule.replace(` || ${GUARDIAN_PEOPLE_READ}`, '')
    app.save(people)
  },
)
