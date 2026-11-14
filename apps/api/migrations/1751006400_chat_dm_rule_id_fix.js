// Poprawka ADR-0049: wielowartościowa relacja dm_participants w PocketBase 0.40.5
// wymaga składni `dm_participants.id ?= @request.auth.id` (sama nazwa pola zwraca 0 rekordów).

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

migrate(
  (app) => {
    for (const [colName, prevExpr, nextExpr] of REPLACEMENTS) {
      const col = app.findCollectionByNameOrId(colName)
      if (typeof col.listRule === 'string') {
        col.listRule = col.listRule.split(prevExpr).join(nextExpr)
      }
      if (typeof col.viewRule === 'string') {
        col.viewRule = col.viewRule.split(prevExpr).join(nextExpr)
      }
      app.save(col)
    }
  },
  (app) => {
    for (const [colName, prevExpr, nextExpr] of REPLACEMENTS) {
      const col = app.findCollectionByNameOrId(colName)
      if (typeof col.listRule === 'string') {
        col.listRule = col.listRule.split(nextExpr).join(prevExpr)
      }
      if (typeof col.viewRule === 'string') {
        col.viewRule = col.viewRule.split(nextExpr).join(prevExpr)
      }
      app.save(col)
    }
  },
)
