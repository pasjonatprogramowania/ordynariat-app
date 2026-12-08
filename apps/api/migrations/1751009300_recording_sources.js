// Nagrania (ADR-0069): oryginał nagrania (WAV, FLAC, OGG, M4A, MP3) wgrany
// przez administrację. Plik jest `protected` (wymaga tokenu) i czytelny tylko
// dla admina pielgrzymki nagrania oraz dla konta `media_worker` (konwersja).
// `cascadeDelete`: usunięcie nagrania kasuje oryginał.
const SUPER = '@request.auth.is_superadmin = true'
const WORKER = '@request.auth.collectionName = "media_worker"'
const ADMIN_OF = (field) =>
  `(@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_OWN = `${ADMIN_OF('recording.category.pilgrimage')}`
const READ = `${SUPER} || ${ADMIN_OWN} || ${WORKER}`
const WRITE = `${SUPER} || ${ADMIN_OWN}`

migrate(
  (app) => {
    const recordings = app.findCollectionByNameOrId('recordings')
    const sources = new Collection({
      type: 'base',
      name: 'recording_sources',
      listRule: READ,
      viewRule: READ,
      createRule: WRITE,
      updateRule: WRITE,
      deleteRule: WRITE,
    })
    sources.fields.add(
      new RelationField({
        name: 'recording',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: recordings.id,
      }),
    )
    sources.fields.add(
      new FileField({
        name: 'file',
        required: true,
        maxSelect: 1,
        maxSize: 209715200,
        protected: true,
        mimeTypes: [
          'audio/wav',
          'audio/x-wav',
          'audio/wave',
          'audio/flac',
          'audio/x-flac',
          'audio/ogg',
          'audio/mpeg',
          'audio/mp4',
          'audio/x-m4a',
          'audio/aac',
        ],
      }),
    )
    sources.indexes = ['CREATE INDEX `idx_recording_sources_recording` ON `recording_sources` (`recording`)']
    sources.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    sources.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    app.save(sources)
  },
  (app) => {
    const sources = app.findCollectionByNameOrId('recording_sources')
    app.delete(sources)
  },
)
