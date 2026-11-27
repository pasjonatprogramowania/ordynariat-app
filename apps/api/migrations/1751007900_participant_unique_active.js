// R-11: atomowa ochrona przed duplikatem zapisu i overbookingiem.
// Hook sprawdza duplikaty przed zapisem, ale dwa równoległe żądania mogą
// przejść kontrolę. Częściowe indeksy domykają wyścig na poziomie SQLite.
migrate(
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    participants.indexes = [
      ...participants.indexes,
      "CREATE UNIQUE INDEX `idx_participants_user_pilgrimage_active` ON `participants` (`user`, `pilgrimage`) WHERE `user` != '' AND `status` != 'cancelled'",
      "CREATE UNIQUE INDEX `idx_participants_email_pilgrimage_active` ON `participants` (lower(`email`), `pilgrimage`) WHERE `email` != '' AND `status` != 'cancelled'",
    ]
    app.save(participants)
  },
  (app) => {
    try {
      const participants = app.findCollectionByNameOrId('participants')
      participants.indexes = participants.indexes.filter(
        (sql) =>
          !sql.includes('idx_participants_user_pilgrimage_active') &&
          !sql.includes('idx_participants_email_pilgrimage_active'),
      )
      app.save(participants)
    } catch {
      /* kolekcja mogła nie istnieć */
    }
  },
)
