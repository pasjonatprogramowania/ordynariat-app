// Issue #582 / ADR-0102: plan per grupa.
//
// `plan_days.groups` (relacja multi), puste = dzień dla wszystkich grup.
// `events.groups` już istnieje, ale dotąd martwe: reguła list/view go nie
// sprawdzała. Teraz wydarzenie jest widoczne, gdy widoczny jest jego dzień
// ORAZ wydarzenie nie ma grup albo pielgrzym jest w jednej z nich.
//
// Warunki pielgrzyma używają `?=` z aliasem `:p` (ADR-0068): zwykłe `=`/`!=`
// na złączeniu `@collection` w PocketBase 0.40.5 działa po wszystkich wierszach
// `participants`, więc anulowany wpis blokowałby dostęp.
const GROUP_PARTICIPANT = (field) =>
  `(${field}:length = 0 || (@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.group ?= ${field}.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist")))`

const DAY_USER_OLD =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)'
const DAY_USER_NEW =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && ' +
  GROUP_PARTICIPANT('groups') +
  ')'

const EVENT_USER_OLD =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && day.is_published = true)'
const EVENT_USER_NEW =
  '((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && day.is_published = true && ' +
  GROUP_PARTICIPANT('day.groups') +
  ' && ' +
  GROUP_PARTICIPANT('groups') +
  ')'

const patchRule = (rule, from, to) =>
  String(rule || '')
    .split(from)
    .join(to)

migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    const days = app.findCollectionByNameOrId('plan_days')
    if (days.fields.fieldNames().indexOf('groups') === -1) {
      days.fields.add(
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
    days.listRule = patchRule(days.listRule, DAY_USER_OLD, DAY_USER_NEW)
    days.viewRule = patchRule(days.viewRule, DAY_USER_OLD, DAY_USER_NEW)
    app.save(days)

    const events = app.findCollectionByNameOrId('events')
    events.listRule = patchRule(events.listRule, EVENT_USER_OLD, EVENT_USER_NEW)
    events.viewRule = patchRule(events.viewRule, EVENT_USER_OLD, EVENT_USER_NEW)
    app.save(events)
  },
  (app) => {
    const days = app.findCollectionByNameOrId('plan_days')
    days.listRule = patchRule(days.listRule, DAY_USER_NEW, DAY_USER_OLD)
    days.viewRule = patchRule(days.viewRule, DAY_USER_NEW, DAY_USER_OLD)
    if (days.fields.fieldNames().indexOf('groups') !== -1) {
      days.fields.removeByName('groups')
    }
    app.save(days)

    const events = app.findCollectionByNameOrId('events')
    events.listRule = patchRule(events.listRule, EVENT_USER_NEW, EVENT_USER_OLD)
    events.viewRule = patchRule(events.viewRule, EVENT_USER_NEW, EVENT_USER_OLD)
    app.save(events)
  },
)
