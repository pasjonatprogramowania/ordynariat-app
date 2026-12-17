// Issue #582 / ADR-0102: aktualności per grupa.
//
// `news.groups` (relacja multi do `groups`), puste = wpis dla całej pielgrzymki.
// Wypełnione = tylko wskazane grupy. Zawężenie jest w regułach list/view, bo
// ukrycie w UI nie odbiera danych z API.
//
// Warunki dla pielgrzyma używają `?=` z aliasem `:p` (ten sam wiersz
// `participants`), bo PocketBase 0.40.5 zwykłe `=`/`!=` na złączeniu `@collection`
// kompiluje do `NOT EXISTS` po wszystkich wierszach tabeli (ADR-0068).
const GROUP_PARTICIPANT =
  '(groups:length = 0 || (@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.group ?= groups.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist")))'
const GROUP_GUARDIAN = '(groups:length = 0 || groups.id ?= @request.auth.guardian_group)'

const USER_OLD =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)'
const USER_NEW =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && ' +
  GROUP_PARTICIPANT +
  ')'
const GUARDIAN_OLD = '((@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage))'
const GUARDIAN_NEW =
  '((@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage) && ' +
  GROUP_GUARDIAN +
  ')'

const patchRule = (rule, from, to) =>
  String(rule || '')
    .split(from)
    .join(to)

migrate(
  (app) => {
    const news = app.findCollectionByNameOrId('news')
    const groups = app.findCollectionByNameOrId('groups')
    if (news.fields.fieldNames().indexOf('groups') === -1) {
      news.fields.add(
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
    news.listRule = patchRule(patchRule(news.listRule, USER_OLD, USER_NEW), GUARDIAN_OLD, GUARDIAN_NEW)
    news.viewRule = patchRule(patchRule(news.viewRule, USER_OLD, USER_NEW), GUARDIAN_OLD, GUARDIAN_NEW)
    app.save(news)
  },
  (app) => {
    const news = app.findCollectionByNameOrId('news')
    news.listRule = patchRule(patchRule(news.listRule, USER_NEW, USER_OLD), GUARDIAN_NEW, GUARDIAN_OLD)
    news.viewRule = patchRule(patchRule(news.viewRule, USER_NEW, USER_OLD), GUARDIAN_NEW, GUARDIAN_OLD)
    if (news.fields.fieldNames().indexOf('groups') !== -1) {
      news.fields.removeByName('groups')
    }
    app.save(news)
  },
)
