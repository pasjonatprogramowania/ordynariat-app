// #559: indeksy pomocnicze pod API Rules i najczęstsze filtry zapytań.
// Bez nich PocketBase skanuje całe tabele przy sprawdzaniu reguł dostępu,
// synchronizacji, limitu OTP i kaskad RODO. Migracja jest addytywna:
// istniejących indeksów nie usuwa, a `down` cofa dokładnie te dodane tutaj.

const INDEXES = [
  // participants: reguły dostępu i listy per pielgrzymka / grupa / status.
  {
    collection: 'participants',
    name: 'idx_participants_pilgrimage_group',
    sql: 'CREATE INDEX `idx_participants_pilgrimage_group` ON `participants` (`pilgrimage`, `group`)',
  },
  {
    collection: 'participants',
    name: 'idx_participants_pilgrimage_status',
    sql: 'CREATE INDEX `idx_participants_pilgrimage_status` ON `participants` (`pilgrimage`, `status`)',
  },
  // news: publiczna lista opublikowanych aktualności pielgrzymki.
  {
    collection: 'news',
    name: 'idx_news_pilgrimage_published_at',
    sql: 'CREATE INDEX `idx_news_pilgrimage_published_at` ON `news` (`pilgrimage`, `is_published`, `published_at`)',
  },
  // user_points: punkty użytkownika w kontekście pielgrzymki (sync offline).
  {
    collection: 'user_points',
    name: 'idx_user_points_user_pilgrimage',
    sql: 'CREATE INDEX `idx_user_points_user_pilgrimage` ON `user_points` (`user`, `pilgrimage`)',
  },
  // access_logs: widok i eksport logów dostępu per pielgrzymka, od najnowszych.
  {
    collection: 'access_logs',
    name: 'idx_access_logs_pilgrimage_created',
    sql: 'CREATE INDEX `idx_access_logs_pilgrimage_created` ON `access_logs` (`pilgrimage`, `created`)',
  },
  // email_messages: limit OTP per adres i szablon w oknie czasu.
  {
    collection: 'email_messages',
    name: 'idx_email_messages_to_template_created',
    sql: 'CREATE INDEX `idx_email_messages_to_template_created` ON `email_messages` (`to`, `template`, `created`)',
  },
  // chat_messages: kaskada odpowiedzi, lista pokoju bez nagrobków, RODO.
  {
    collection: 'chat_messages',
    name: 'idx_chat_messages_reply_to',
    sql: 'CREATE INDEX `idx_chat_messages_reply_to` ON `chat_messages` (`reply_to`)',
  },
  {
    collection: 'chat_messages',
    name: 'idx_chat_messages_room_deleted_created',
    sql: 'CREATE INDEX `idx_chat_messages_room_deleted_created` ON `chat_messages` (`room`, `deleted_at`, `created`)',
  },
  // chat_reactions: kaskada po użytkowniku przy usunięciu konta.
  {
    collection: 'chat_reactions',
    name: 'idx_chat_reactions_user',
    sql: 'CREATE INDEX `idx_chat_reactions_user` ON `chat_reactions` (`user`)',
  },
  // chat_pins: sprzątanie przypięć usuniętej wiadomości.
  {
    collection: 'chat_pins',
    name: 'idx_chat_pins_message',
    sql: 'CREATE INDEX `idx_chat_pins_message` ON `chat_pins` (`message`)',
  },
  // chat_push_outbox: powiadomienia do usunięcia razem z wiadomością.
  {
    collection: 'chat_push_outbox',
    name: 'idx_chat_push_outbox_message',
    sql: 'CREATE INDEX `idx_chat_push_outbox_message` ON `chat_push_outbox` (`message`)',
  },
  // chat_poll_votes: sprzątanie głosów po usunięciu ankiety.
  {
    collection: 'chat_poll_votes',
    name: 'idx_chat_poll_votes_poll',
    sql: 'CREATE INDEX `idx_chat_poll_votes_poll` ON `chat_poll_votes` (`poll`)',
  },
]

// Kolejność kolekcji bez powtórzeń (zachowana kolejność z INDEXES).
function collectionNames() {
  var names = []
  for (var i = 0; i < INDEXES.length; i++) {
    if (names.indexOf(INDEXES[i].collection) === -1) names.push(INDEXES[i].collection)
  }
  return names
}

// Czy dany indeks jest już w kolekcji. Nazwa w SQL jest w backtickach, więc
// dopasowujemy ją dokładnie - inaczej `idx_x` pasowałoby do `idx_x_user`.
function hasIndex(indexes, name) {
  var needle = '`' + name + '`'
  for (var i = 0; i < indexes.length; i++) {
    if (String(indexes[i]).indexOf(needle) !== -1) return true
  }
  return false
}

migrate(
  (app) => {
    var names = collectionNames()
    for (var c = 0; c < names.length; c++) {
      var col = app.findCollectionByNameOrId(names[c])
      var changed = false
      for (var i = 0; i < INDEXES.length; i++) {
        var item = INDEXES[i]
        if (item.collection !== names[c]) continue
        if (hasIndex(col.indexes, item.name)) continue
        col.indexes.push(item.sql)
        changed = true
      }
      if (changed) app.save(col)
    }
  },
  (app) => {
    var names = collectionNames()
    for (var c = 0; c < names.length; c++) {
      var col = app.findCollectionByNameOrId(names[c])
      var kept = []
      var changed = false
      for (var i = 0; i < col.indexes.length; i++) {
        var entry = String(col.indexes[i])
        var remove = false
        for (var j = 0; j < INDEXES.length; j++) {
          var item = INDEXES[j]
          if (item.collection !== names[c]) continue
          if (entry.indexOf('`' + item.name + '`') !== -1) {
            remove = true
            break
          }
        }
        if (remove) changed = true
        else kept.push(col.indexes[i])
      }
      if (changed) {
        col.indexes = kept
        app.save(col)
      }
    }
  },
)
