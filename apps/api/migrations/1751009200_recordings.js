// Nagrania (ADR-0069): rekord nagrania widoczny dla pielgrzyma (status = ready)
// i dla administracji swojej pielgrzymki. Oryginał (`source`) jest w osobnej
// kolekcji `recording_sources` - reguła widoku nie chroni pojedynczego pola
// pliku, więc oryginał nie może wisieć na rekordzie czytelnym dla pielgrzyma.
// - `audio`: plik wynikowy AAC m4a (publiczny po URL, dostęp przez regułę listy),
// - `status`: administracja tworzy i ponawia `pending`, worker wykonuje
//   `pending -> processing -> ready | failed`.
const SUPER = '@request.auth.is_superadmin = true'
const USERS = '@request.auth.collectionName = "users"'
const WORKER = '@request.auth.collectionName = "media_worker"'
const ADMIN_OF = (field) =>
  `(@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "" && ${field} = @request.auth.assigned_pilgrimage)`
const READ = `${SUPER} || ${ADMIN_OF('category.pilgrimage')} || (${USERS} && status = "ready" && (category.pilgrimage = "" || category.pilgrimage = @request.auth.assigned_pilgrimage)) || ${WORKER}`
const WRITE = `${SUPER} || ${ADMIN_OF('category.pilgrimage')}`
const WORKER_WRITE = `${WRITE} || ${WORKER}`

migrate(
  (app) => {
    const categories = app.findCollectionByNameOrId('recording_categories')
    const recordings = new Collection({
      type: 'base',
      name: 'recordings',
      listRule: READ,
      viewRule: READ,
      createRule: WRITE,
      updateRule: WORKER_WRITE,
      deleteRule: WRITE,
    })
    recordings.fields.add(
      new RelationField({
        name: 'category',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: categories.id,
      }),
    )
    recordings.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    recordings.fields.add(new TextField({ name: 'description', required: false, max: 1000 }))
    recordings.fields.add(new NumberField({ name: 'sort_order', required: false }))
    recordings.fields.add(
      new FileField({
        name: 'audio',
        required: false,
        maxSelect: 1,
        maxSize: 104857600,
        mimeTypes: ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
      }),
    )
    recordings.fields.add(new NumberField({ name: 'duration_s', required: false, min: 0 }))
    recordings.fields.add(new NumberField({ name: 'size_bytes', required: false, min: 0 }))
    recordings.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['pending', 'processing', 'ready', 'failed'],
      }),
    )
    recordings.fields.add(new TextField({ name: 'error', required: false, max: 1000 }))
    recordings.indexes = [
      'CREATE INDEX `idx_recordings_category_status` ON `recordings` (`category`, `status`)',
      'CREATE INDEX `idx_recordings_status` ON `recordings` (`status`)',
    ]
    recordings.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    recordings.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    app.save(recordings)
  },
  (app) => {
    const recordings = app.findCollectionByNameOrId('recordings')
    app.delete(recordings)
  },
)
