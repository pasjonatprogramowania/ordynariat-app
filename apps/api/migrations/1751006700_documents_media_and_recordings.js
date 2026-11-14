// E11-12: Rozszerzenie pola `file` w kolekcji `pilgrimage_documents` o wszystkie
// formaty dokumentów (DOCX, DOC, PDF, ODT, RTF, TXT, CSV, XLS, XLSX, PPT, PPTX),
// obrazów (PNG, JPG, WEBP, GIF, SVG, BMP, AVIF, HEIC) oraz nagrań audio/wideo
// (MP3, WAV, OGG, M4A, AAC, FLAC, MP4, WEBM, MOV, M4V) i podniesienie limitu do 50 MB.

migrate(
  (app) => {
    const docs = app.findCollectionByNameOrId('pilgrimage_documents')
    const field = docs.fields.getByName('file')
    if (field) {
      field.mimeTypes = []
      field.maxSize = 50 * 1024 * 1024
      app.save(docs)
    }
  },
  (app) => {
    const docs = app.findCollectionByNameOrId('pilgrimage_documents')
    const field = docs.fields.getByName('file')
    if (field) {
      field.mimeTypes = ['application/pdf']
      field.maxSize = 10 * 1024 * 1024
      app.save(docs)
    }
  },
)
