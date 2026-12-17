// Zdjęcie wydarzenia w planie pielgrzymki (ADR-0102).
//
// `events.image` - FileField, max 1 plik, obrazy JPEG/PNG/WEBP/GIF do 5 MB,
// bez SVG (może zawierać skrypt). Plik jest `protected` (R-07): dostęp wymaga
// tokenu plików, tak jak `news.image` i `pilgrimage_documents.file`.
//
// Rollback usuwa pole; pliki w `pb_data` sprząta retencja PocketBase
// po usunięciu pola.
migrate(
  (app) => {
    const events = app.findCollectionByNameOrId('events')
    if (events.fields.fieldNames().indexOf('image') === -1) {
      events.fields.add(
        new FileField({
          name: 'image',
          required: false,
          maxSelect: 1,
          maxSize: 5242880,
          mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
          protected: true,
        }),
      )
    }
    app.save(events)
  },
  (app) => {
    const events = app.findCollectionByNameOrId('events')
    const image = events.fields.getByName('image')
    if (image) events.fields.removeById(image.id)
    app.save(events)
  },
)
