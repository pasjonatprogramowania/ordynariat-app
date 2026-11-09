// Rola opiekuna grupy (ADR-0042): read-only jak admin + uczestnicy własnej
// grupy + tworzenie aktualności. Panel Użytkownicy pokazuje tylko role
// admin/opiekun (twarda reguła serwerowa, nie tylko filtr klienta).
//
// - `users.role` dostaje wartość `opiekun` (additive, bez ruszania `user`/`admin`).
// - `users.guardian_group` (opcjonalna relacja do `groups`, max 1, bez cascade
//   delete) trzyma przypisanie opiekuna do grupy; ustawia je admin/superadmin.
//   Łańcuch `leader_participant → participants.user` jest niewiarygodny dla
//   opiekunów zakładanych przez organizatora (puste `participants.user`).
// - `participants` list/view: opiekun widzi rekordy swojej grupy w swojej
//   pielgrzymce; klauzule właściciela wymagają odtąd `role = "user"`, więc
//   opiekun niczego nie tworzy ani nie edytuje (PATCH → 403).
// - `news` create: opiekun w swojej pielgrzymce; update/delete bez zmian
//   (tylko admin → PATCH opiekuna daje 403). List/view: opiekun czyta
//   opublikowane jak pielgrzym.
// - `users` list/view: klauzula admina wymaga `role != "user"` — konta zwykłych
//   uczestników znikają z panelu. Update/delete bez zmian (przepływ
//   przypisywania kont bez pielgrzymki zostaje).
// - `users` create: superadministrator bez zmian; administrator pielgrzymki
//   P może założyć TYLKO konto opiekuna ze swojej pielgrzymki (szczegóły
//   i walidacja grupy w hooku users-guard, ADR-0042a).
const GUARDIAN_GROUP_CLAUSE =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group = @request.auth.guardian_group && pilgrimage = @request.auth.assigned_pilgrimage)'
const GUARDIAN_NEWS_WRITE =
  '(@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage)'
// Zakładanie kont: superadministrator bez zmian; administrator pielgrzymki
// przechodzi regułę (dokładną walidację robi hook users-guard: TYLKO rola
// opiekun, TYLKO własna pielgrzymka, grupa z tej pielgrzymki; reszta jest
// zerowana jak dotąd). Reguły nie czytają @request.data (resolver PB 0.40
// odrzuca takie odwołania przy zapisie kolekcji).
const USERS_CREATE_RULE =
  '@request.auth.is_superadmin = true || (@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "")'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const groups = app.findCollectionByNameOrId('groups')

    const role = users.fields.getByName('role')
    if (role.values.indexOf('opiekun') === -1) {
      role.values = [...role.values, 'opiekun']
    }
    if (users.fields.fieldNames().indexOf('guardian_group') === -1) {
      users.fields.add(
        new RelationField({
          name: 'guardian_group',
          required: false,
          minSelect: 0,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: groups.id,
        }),
      )
    }
    app.save(users)

    const usersCol = app.findCollectionByNameOrId('users')
    usersCol.listRule = usersCol.listRule.replace(
      '&& is_superadmin != true && (assigned_pilgrimage',
      '&& is_superadmin != true && role != "user" && (assigned_pilgrimage',
    )
    usersCol.viewRule = usersCol.viewRule.replace(
      '&& is_superadmin != true && (assigned_pilgrimage',
      '&& is_superadmin != true && role != "user" && (assigned_pilgrimage',
    )
    if (usersCol.createRule !== USERS_CREATE_RULE) {
      usersCol.createRule = USERS_CREATE_RULE
    }
    app.save(usersCol)

    const participants = app.findCollectionByNameOrId('participants')
    if (participants.listRule.indexOf('opiekun') === -1) {
      participants.listRule = `${participants.listRule} || ${GUARDIAN_GROUP_CLAUSE}`
    }
    if (participants.viewRule.indexOf('opiekun') === -1) {
      participants.viewRule = `${participants.viewRule} || ${GUARDIAN_GROUP_CLAUSE}`
    }
    participants.createRule = participants.createRule.replace(
      '(@request.auth.id != "" && user = @request.auth.id)',
      '(@request.auth.id != "" && @request.auth.role = "user" && user = @request.auth.id)',
    )
    participants.updateRule = participants.updateRule.replace(
      '(@request.auth.id != "" && user = @request.auth.id && status != "cancelled")',
      '(@request.auth.id != "" && @request.auth.role = "user" && user = @request.auth.id && status != "cancelled")',
    )
    app.save(participants)

    const news = app.findCollectionByNameOrId('news')
    if (news.listRule.indexOf('opiekun') === -1) {
      news.listRule = `${news.listRule} || ((${GUARDIAN_NEWS_WRITE}) && pilgrimage.status = "published" && is_published = true)`
    }
    if (news.viewRule.indexOf('opiekun') === -1) {
      news.viewRule = `${news.viewRule} || ((${GUARDIAN_NEWS_WRITE}) && pilgrimage.status = "published" && is_published = true)`
    }
    if (news.createRule.indexOf('opiekun') === -1) {
      news.createRule = `${news.createRule} || ${GUARDIAN_NEWS_WRITE}`
    }
    app.save(news)
  },
  (app) => {
    const news = app.findCollectionByNameOrId('news')
    const newsReadClause = ` || ((${GUARDIAN_NEWS_WRITE}) && pilgrimage.status = "published" && is_published = true)`
    news.listRule = news.listRule.replace(newsReadClause, '')
    news.viewRule = news.viewRule.replace(newsReadClause, '')
    news.createRule = news.createRule.replace(` || ${GUARDIAN_NEWS_WRITE}`, '')
    app.save(news)

    const participants = app.findCollectionByNameOrId('participants')
    participants.listRule = participants.listRule.replace(` || ${GUARDIAN_GROUP_CLAUSE}`, '')
    participants.viewRule = participants.viewRule.replace(` || ${GUARDIAN_GROUP_CLAUSE}`, '')
    participants.createRule = participants.createRule.replace(
      '(@request.auth.id != "" && @request.auth.role = "user" && user = @request.auth.id)',
      '(@request.auth.id != "" && user = @request.auth.id)',
    )
    participants.updateRule = participants.updateRule.replace(
      '(@request.auth.id != "" && @request.auth.role = "user" && user = @request.auth.id && status != "cancelled")',
      '(@request.auth.id != "" && user = @request.auth.id && status != "cancelled")',
    )
    app.save(participants)

    const users = app.findCollectionByNameOrId('users')
    users.listRule = users.listRule.replace(
      ' && role != "user" && (assigned_pilgrimage',
      ' && (assigned_pilgrimage',
    )
    users.viewRule = users.viewRule.replace(
      ' && role != "user" && (assigned_pilgrimage',
      ' && (assigned_pilgrimage',
    )
    users.createRule = null
    if (users.fields.fieldNames().indexOf('guardian_group') !== -1) {
      users.fields.removeByName('guardian_group')
    }
    const role = users.fields.getByName('role')
    role.values = (role.values || []).filter((value) => value !== 'opiekun')
    app.save(users)
  },
)
