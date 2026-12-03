// P0 (audyt #338): anonim czytał chat_messages. W PocketBase 0.40.5 puste
// `@request.auth.id` ("") pasuje do `?=` na pustej relacji (dm_participants,
// participants.user), więc reguły bez strażnika zwracały rekordy bez logowania.
// Poprawka: wymagaj zalogowania + niepustej listy uczestników DM.

const GUARD = '@request.auth.id != "" && ('
const DM_OLD = '(room_type = "direct" && dm_participants.id ?= @request.auth.id)'
const DM_NEW =
  '(room_type = "direct" && dm_participants:length > 0 && dm_participants.id ?= @request.auth.id)'

const harden = (rule) => {
  if (rule == null) return null
  const text = String(rule)
  if (!text || text.startsWith(GUARD)) return text
  return GUARD + text.split(DM_OLD).join(DM_NEW) + ')'
}

const relax = (rule) => {
  if (rule == null) return null
  const text = String(rule)
  if (!text.startsWith(GUARD) || !text.endsWith(')')) return text
  return text.slice(GUARD.length, -1).split(DM_NEW).join(DM_OLD)
}

const apply = (app, fn) => {
  const col = app.findCollectionByNameOrId('chat_messages')
  const list = fn(col.listRule)
  const view = fn(col.viewRule)
  if (list !== null) col.listRule = list
  if (view !== null) col.viewRule = view
  app.save(col)
}

migrate(
  (app) => apply(app, harden),
  (app) => apply(app, relax),
)
