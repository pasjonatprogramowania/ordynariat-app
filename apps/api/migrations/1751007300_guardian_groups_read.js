// H-02: opiekun widzi w panelu wlasna grupe.
//
// `groups.listRule/viewRule` nie mialy galezi dla roli `opiekun`, wiec opiekun
// dostawal pusta liste grup (0 rekordow), mimo ze regula `participants` jego
// grupe juz przepuszczala. W panelu zakladka "Grupy" byla pusta, a ekran
// "Opiekun ma tylko wlasna grupe" (test jednostkowy) mial mock repozytorium
// i tego nie wywalal.
//
// Gaiaz jest waska: opiekun widzi dokladnie jedna grupe - swoja - i tylko
// w swojej pielgrzymce. Wszystkie inne grupy pozostaja niewidoczne.
const GUARDIAN_GROUP =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && id = @request.auth.guardian_group && pilgrimage = @request.auth.assigned_pilgrimage)'

migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    if (groups.listRule.indexOf('opiekun') === -1) {
      groups.listRule = `${groups.listRule} || ${GUARDIAN_GROUP}`
    }
    if (groups.viewRule.indexOf('opiekun') === -1) {
      groups.viewRule = `${groups.viewRule} || ${GUARDIAN_GROUP}`
    }
    app.save(groups)
  },
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    groups.listRule = groups.listRule.split(` || ${GUARDIAN_GROUP}`).join('')
    groups.viewRule = groups.viewRule.split(` || ${GUARDIAN_GROUP}`).join('')
    app.save(groups)
  },
)
