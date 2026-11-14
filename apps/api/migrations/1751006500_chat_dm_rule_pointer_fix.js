// Poprawka ADR-0049: w Goja (PocketBase 0.40.5) pola *string kolekcji mają typeof === 'object',
// więc migracja 1751006400 pomijała zamianę przy `typeof col.listRule === 'string'`.
// Nowa migracja czyta wartość przez `String(col.listRule)` i ustawia `.id ?= @request.auth.id`.

const REPLACEMENTS = [
  ['chat_rooms', 'dm_participants ?= @request.auth.id', 'dm_participants.id ?= @request.auth.id'],
  ['chat_messages', 'dm_participants ?= @request.auth.id', 'dm_participants.id ?= @request.auth.id'],
  ['chat_pins', 'dm_participants ?= @request.auth.id', 'dm_participants.id ?= @request.auth.id'],
  [
    'chat_reactions',
    'message.dm_participants ?= @request.auth.id',
    'message.dm_participants.id ?= @request.auth.id',
  ],
  ['chat_polls', 'room.dm_participants ?= @request.auth.id', 'room.dm_participants.id ?= @request.auth.id'],
  [
    'chat_poll_votes',
    'poll.room.dm_participants ?= @request.auth.id',
    'poll.room.dm_participants.id ?= @request.auth.id',
  ],
]

const rewriteRule = (rule, fromExpr, toExpr) => {
  if (rule == null) return null
  const text = String(rule)
  if (!text) return text
  return text.split(fromExpr).join(toExpr)
}

migrate(
  (app) => {
    for (const [colName, prevExpr, nextExpr] of REPLACEMENTS) {
      const col = app.findCollectionByNameOrId(colName)
      const nextList = rewriteRule(col.listRule, prevExpr, nextExpr)
      const nextView = rewriteRule(col.viewRule, prevExpr, nextExpr)
      if (nextList !== null) col.listRule = nextList
      if (nextView !== null) col.viewRule = nextView
      app.save(col)
    }
  },
  (app) => {
    for (const [colName, prevExpr, nextExpr] of REPLACEMENTS) {
      const col = app.findCollectionByNameOrId(colName)
      const prevList = rewriteRule(col.listRule, nextExpr, prevExpr)
      const prevView = rewriteRule(col.viewRule, nextExpr, prevExpr)
      if (prevList !== null) col.listRule = prevList
      if (prevView !== null) col.viewRule = prevView
      app.save(col)
    }
  },
)
