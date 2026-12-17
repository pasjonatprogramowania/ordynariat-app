// Issue #582 / ADR-0104: nagrania per grupa.
//
// `recording_categories.groups` (relacja multi), puste = kategoria dla wszystkich.
// Nagranie dziedziczy widoczność kategorii: reguła `recordings` sprawdza
// `category.groups`, więc nie duplikujemy pola na każdym nagraniu.
//
// Warunki członkostwa używają `?=` (ADR-0068). Pielgrzym: aktywny uczestnik
// jednej z grup; opiekun: `users.guardian_group`. Pielgrzymka nie jest
// porównywana, bo kategoria może być wspólna (`pilgrimage = ""`), a grupa
// i tak należy do jednej pielgrzymki.
const MEMBER_OF = (field) =>
  `((@request.auth.role = "user" && @collection.participants:p.group ?= ${field}.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist")) || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && ${field}.id ?= @request.auth.guardian_group))`

const CAT_OLD =
  '(@request.auth.collectionName = "users" && (pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage))'
const CAT_NEW =
  '(@request.auth.collectionName = "users" && (pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage) && (groups:length = 0 || ' +
  MEMBER_OF('groups') +
  '))'

const REC_OLD =
  '(@request.auth.collectionName = "users" && status = "ready" && (category.pilgrimage = "" || category.pilgrimage = @request.auth.assigned_pilgrimage))'
const REC_NEW =
  '(@request.auth.collectionName = "users" && status = "ready" && (category.pilgrimage = "" || category.pilgrimage = @request.auth.assigned_pilgrimage) && (category.groups:length = 0 || ' +
  MEMBER_OF('category.groups') +
  '))'

const patchRule = (rule, from, to) =>
  String(rule || '')
    .split(from)
    .join(to)

migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    const categories = app.findCollectionByNameOrId('recording_categories')
    if (categories.fields.fieldNames().indexOf('groups') === -1) {
      categories.fields.add(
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
    categories.listRule = patchRule(categories.listRule, CAT_OLD, CAT_NEW)
    categories.viewRule = patchRule(categories.viewRule, CAT_OLD, CAT_NEW)
    app.save(categories)

    const recordings = app.findCollectionByNameOrId('recordings')
    recordings.listRule = patchRule(recordings.listRule, REC_OLD, REC_NEW)
    recordings.viewRule = patchRule(recordings.viewRule, REC_OLD, REC_NEW)
    app.save(recordings)
  },
  (app) => {
    const categories = app.findCollectionByNameOrId('recording_categories')
    categories.listRule = patchRule(categories.listRule, CAT_NEW, CAT_OLD)
    categories.viewRule = patchRule(categories.viewRule, CAT_NEW, CAT_OLD)
    if (categories.fields.fieldNames().indexOf('groups') !== -1) {
      categories.fields.removeByName('groups')
    }
    app.save(categories)

    const recordings = app.findCollectionByNameOrId('recordings')
    recordings.listRule = patchRule(recordings.listRule, REC_NEW, REC_OLD)
    recordings.viewRule = patchRule(recordings.viewRule, REC_NEW, REC_OLD)
    app.save(recordings)
  },
)
