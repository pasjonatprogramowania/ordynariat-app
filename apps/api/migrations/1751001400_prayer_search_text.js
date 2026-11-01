// Migracja: znormalizowany tekst wyszukiwania dla modlitw (ADR-0022).
// `search_text` pozwala szukać bez polskich znaków i obejmuje tytuł, kategorię
// oraz treść. Pieśni mają to pole od migracji 1751001200.
migrate(
  (app) => {
    const prayers = app.findCollectionByNameOrId('prayers')
    prayers.fields.add(new TextField({ name: 'search_text', required: false, max: 50000 }))
    app.save(prayers)
  },
  (app) => {
    const prayers = app.findCollectionByNameOrId('prayers')
    prayers.fields.removeByName('search_text')
    app.save(prayers)
  },
)
