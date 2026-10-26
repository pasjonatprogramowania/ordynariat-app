// Migracja: proweniencja treści (ADR-0018, issue #156).
// Dodaje pola źródła, licencji i weryfikacji do `songs` i `prayers` oraz
// zaostrza reguły odczytu: publicznie widoczny jest tylko rekord opublikowany,
// który ma źródło, licencję i wpis weryfikacji. `unknown`/`forbidden` nigdy
// nie przechodzą bramki, nawet jeśli `is_published = true`.
//
// Rollback usuwa pola i przywraca poprzednie reguły z migracji 1751000400.
// Kolejność pól jest istotna tylko dla czytelności schematu.

const ADMIN = '@request.auth.role = "admin"'

const LICENSE_STATUSES = [
  'public_domain',
  'cc_by',
  'cc_by_sa',
  'cc_by_nd',
  'permission',
  'licensed',
  'unknown',
  'forbidden',
]

const PROVENANCE_TEXT_FIELDS = [
  ['author_text', 200],
  ['author_music', 200],
  ['translator', 200],
  ['arrangement', 200],
  ['death_dates', 300],
  ['source_name', 300],
  ['source_page', 120],
  ['second_source_name', 300],
  ['license_code', 120],
  ['attribution', 1000],
  ['verified_by', 160],
  ['verification_note', 4000],
]

const PROVENANCE_URL_FIELDS = ['source_url', 'second_source_url', 'license_url']
const PROVENANCE_DATE_FIELDS = ['source_accessed_at', 'verified_at']

const addProvenanceFields = (collection) => {
  for (const [name, max] of PROVENANCE_TEXT_FIELDS) {
    collection.fields.add(new TextField({ name, required: false, max }))
  }
  for (const name of PROVENANCE_URL_FIELDS) {
    collection.fields.add(new URLField({ name, required: false }))
  }
  for (const name of PROVENANCE_DATE_FIELDS) {
    collection.fields.add(new DateField({ name, required: false }))
  }
  collection.fields.add(
    new SelectField({
      name: 'license_status',
      required: false,
      maxSelect: 1,
      values: LICENSE_STATUSES,
    }),
  )
}

const removeProvenanceFields = (collection) => {
  for (const [name] of PROVENANCE_TEXT_FIELDS) collection.fields.removeByName(name)
  for (const name of PROVENANCE_URL_FIELDS) collection.fields.removeByName(name)
  for (const name of PROVENANCE_DATE_FIELDS) collection.fields.removeByName(name)
  collection.fields.removeByName('license_status')
}

const PUBLISH_GATE = [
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

const PUBLIC_RULE = `(${PUBLISH_GATE}) || ${ADMIN}`
const OLD_RULE = `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`

migrate(
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      addProvenanceFields(collection)
      collection.listRule = PUBLIC_RULE
      collection.viewRule = PUBLIC_RULE
      app.save(collection)

      // Istniejące treści demonstracyjne nie mają proweniencji - zostają
      // wycofane z publikacji, dopóki człowiek nie uzupełni rejestru.
      const records = app.findAllRecords(name)
      for (const record of records) {
        record.set('license_status', 'unknown')
        record.set('is_published', false)
        app.save(record)
      }
    }
  },
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      removeProvenanceFields(collection)
      collection.listRule = OLD_RULE
      collection.viewRule = OLD_RULE
      app.save(collection)
    }
  },
)
