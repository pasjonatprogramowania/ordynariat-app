// Naprawa regul dostepu czatu: warunek `@collection.participants.status != "cancelled"`
// dziala w PocketBase 0.40.5 jak globalne NOT EXISTS po calej kolekcji uczestnikow,
// a nie per rekord. Skutek: jeden anulowany uczestnik (gdziekolwiek) ukrywajacy
// pokoje, wiadomosci i reakcje WSZYSTKIM pielgrzymom (listy REST zwracaly 0 pokoi).
// Zamiana na pozytywna liste statusow z `?=` przywraca korelacje per rekord
// (zweryfikowane empirycznie: wlasny cancelled nadal zabiera dostep).
// Intencja regul bez zmian (ADR-0049): uczestnik aktywny (pending/confirmed/waitlist).

const BROKEN = '@collection.participants.status != "cancelled"'
const FIXED =
  '(@collection.participants.status ?= "pending" || @collection.participants.status ?= "confirmed" || @collection.participants.status ?= "waitlist")'
const COLLECTIONS = [
  'chat_mention_groups',
  'chat_messages',
  'chat_pins',
  'chat_poll_votes',
  'chat_polls',
  'chat_reactions',
  'chat_rooms',
  'participants',
]
const RULE_KEYS = ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule']

const rewrite = (app, fromExpr, toExpr) => {
  for (const colName of COLLECTIONS) {
    const col = app.findCollectionByNameOrId(colName)
    let changed = false
    for (const key of RULE_KEYS) {
      const current = col[key]
      if (current == null) continue
      const text = String(current)
      if (text.includes(fromExpr)) {
        col[key] = text.split(fromExpr).join(toExpr)
        changed = true
      }
    }
    if (changed) app.save(col)
  }
}

migrate(
  (app) => {
    rewrite(app, BROKEN, FIXED)
  },
  (app) => {
    rewrite(app, FIXED, BROKEN)
  },
)
