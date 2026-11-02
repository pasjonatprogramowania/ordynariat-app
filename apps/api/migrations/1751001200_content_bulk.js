// Migracja: zbiorczy import treści i bramka publikacji bez licencji (ADR-0022).
//
// 1. `songs.search_text` - zdenormalizowany tytuł i tekst do wyszukiwania
//    serwerowego; wypełniany przez importer treści.
// 2. Kolekcja `content_imports` - znacznik wersji importu per pielgrzymka.
// 3. Reguły `songs`/`prayers` przestają wymagać `license_status` i pól licencji.
//    Pola zostają w schemacie (trzy wydania na usunięcie, D-14), ale publikacja
//    zależy wyłącznie od źródła i weryfikacji (ADR-0018 po zmianie z 2026-11-01).
const ADMIN = '@request.auth.role = "admin"'

const PUBLISH_GATE = [
  'pilgrimage.status = "published"',
  'is_published = true',
  'source_name != ""',
  'source_url != ""',
  'source_accessed_at != ""',
  'verified_at != ""',
  'verified_by != ""',
].join(' && ')

const PUBLIC_RULE = `(${PUBLISH_GATE}) || ${ADMIN}`

// Reguła sprzed tej migracji - potrzebna do rollbacku.
const OLD_PUBLISH_GATE = [
  'pilgrimage.status = "published"',
  'is_published = true',
  '(license_status = "public_domain" || license_status = "cc_by" || license_status = "cc_by_sa" || license_status = "cc_by_nd" || license_status = "permission" || license_status = "licensed")',
  'source_name != ""',
  'source_url != ""',
  'source_accessed_at != ""',
  'verified_at != ""',
  'verified_by != ""',
  '(license_status != "public_domain" || death_dates != "")',
  '(license_status != "cc_by" || (attribution != "" && license_url != ""))',
  '(license_status != "cc_by_sa" || (attribution != "" && license_url != ""))',
  '(license_status != "cc_by_nd" || (attribution != "" && license_url != ""))',
].join(' && ')

const OLD_RULE = `(${OLD_PUBLISH_GATE}) || ${ADMIN}`

migrate(
  (app) => {
    const songs = app.findCollectionByNameOrId('songs')
    songs.fields.add(new TextField({ name: 'search_text', required: false, max: 50000 }))
    // Link do wykonania na YouTube jest opcjonalny: brak = UI pokazuje wyszukiwanie.
    songs.fields.add(new URLField({ name: 'youtube_url', required: false }))
    songs.listRule = PUBLIC_RULE
    songs.viewRule = PUBLIC_RULE
    app.save(songs)

    const prayers = app.findCollectionByNameOrId('prayers')
    prayers.listRule = PUBLIC_RULE
    prayers.viewRule = PUBLIC_RULE
    app.save(prayers)

    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const imports = new Collection({
      type: 'base',
      name: 'content_imports',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    imports.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    imports.fields.add(new TextField({ name: 'version', required: true, max: 32 }))
    imports.fields.add(new DateField({ name: 'imported_at', required: false }))
    imports.fields.add(new NumberField({ name: 'items', required: false }))
    imports.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    imports.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    imports.indexes = [
      'CREATE UNIQUE INDEX `idx_content_imports_pilgrimage_version` ON `content_imports` (`pilgrimage`, `version`)',
    ]
    app.save(imports)
  },
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = OLD_RULE
      collection.viewRule = OLD_RULE
      app.save(collection)
    }
    const songs = app.findCollectionByNameOrId('songs')
    songs.fields.removeByName('search_text')
    app.save(songs)
    app.delete(app.findCollectionByNameOrId('content_imports'))
  },
)
