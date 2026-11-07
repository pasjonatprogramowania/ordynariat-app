// Załączniki jako pliki PocketBase (ADR-0038): wybór pliku z dysku
// zamiast ręcznego wklejania adresu.
//
// - `pilgrimage_documents.file` (FileField, max 1, PDF/DOC/DOCX, ~20 MB),
// - `news.image` (FileField, max 1, obrazy, ~5 MB),
// - `news.file` (FileField, max 1, dokumenty PDF/DOC/DOCX, ~20 MB).
//
// Istniejące pola `file_url`/`image_url` zostają jako fallback dla linków
// zewnętrznych. Rollback usuwa trzy pola plikowe (dane w `pb_data` sprząta
// retencja plików PocketBase po usunięciu pola).
migrate(
  (app) => {
    const documents = app.findCollectionByNameOrId('pilgrimage_documents')
    if (documents.fields.fieldNames().indexOf('file') === -1) {
      documents.fields.add(
        new FileField({
          name: 'file',
          required: false,
          maxSelect: 1,
          maxSize: 20971520,
          mimeTypes: [
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ],
        }),
      )
    }
    app.save(documents)

    const news = app.findCollectionByNameOrId('news')
    if (news.fields.fieldNames().indexOf('image') === -1) {
      news.fields.add(
        new FileField({
          name: 'image',
          required: false,
          maxSelect: 1,
          maxSize: 5242880,
          mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
        }),
      )
    }
    if (news.fields.fieldNames().indexOf('file') === -1) {
      news.fields.add(
        new FileField({
          name: 'file',
          required: false,
          maxSelect: 1,
          maxSize: 20971520,
          mimeTypes: [
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ],
        }),
      )
    }
    app.save(news)
  },
  (app) => {
    const documents = app.findCollectionByNameOrId('pilgrimage_documents')
    const docFile = documents.fields.getByName('file')
    if (docFile) documents.fields.removeById(docFile.id)
    app.save(documents)

    const news = app.findCollectionByNameOrId('news')
    for (const name of ['image', 'file']) {
      const field = news.fields.getByName(name)
      if (field) news.fields.removeById(field.id)
    }
    app.save(news)
  },
)
