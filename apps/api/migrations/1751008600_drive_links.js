// Issue #360 / ADR-0068: linki do zasobów zewnętrznych (dysk) per grupa.
//
// `drive_links` to lista linków organizatora (Google Drive, OneDrive, SharePoint).
// `groups` puste = link dla całej pielgrzymki; wypełnione = tylko dla wskazanych grup.
//
// Odczyt:
// - pielgrzym (`user`): pielgrzymka przypisana i (link ogólny albo aktywny uczestnik
//   grupy z linku). Wszystkie warunki na `participants` używają operatorów `?=`
//   (dopasowanie dowolnego wiersza). Zwykłe `=` i `!=` na złączeniu `@collection`
//   PocketBase 0.40.5 kompiluje do `NOT EXISTS` po WSZYSTKICH wierszach `participants`
//   (nie tylko tych z linku): jeden anulowany wpis albo uczestnik innej pielgrzymki
//   blokował wtedy dostęp wszystkim. Sprawdzone zapytaniem SQL z trybu dev i testem
//   integracyjnym `tests/integration/drive-links.test.mjs`. Status „aktywny” to
//   lista pozytywna (`pending`, `confirmed`, `waitlist`), bo `cancelled` jest jedynym
//   statusem wykluczonym.
// - opiekun: pielgrzymka przypisana i (link ogólny albo jego `guardian_group` na liście `groups`);
// - admin pielgrzymki i superadmin: wszystkie linki pielgrzymki.
// Zapis: tylko admin pielgrzymki i superadmin.
//
// `url` to tekst z wzorcem http(s), a nie typ `url`: walidator PocketBase nie ogranicza
// schematu, a `javascript:` i `data:` muszą być odrzucone przez API.
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN_OF = '(@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)'
// Relacja multi: w PocketBase 0.40.5 dopasowanie działa przez `groups.id` (kropka),
// goły `groups ?= x` nie trafia w żaden element (sprawdzone filtrem i regułą).
const GUARDIAN_OF =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && pilgrimage = @request.auth.assigned_pilgrimage && (groups:length = 0 || groups.id ?= @request.auth.guardian_group))'
const PILGRIM_OF =
  '(@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage && (groups:length = 0 || (@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.group ?= groups.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist"))))'
const READ = `${SUPER} || ${ADMIN_OF} || ${GUARDIAN_OF} || ${PILGRIM_OF}`
const WRITE = `${SUPER} || ${ADMIN_OF}`

migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const groups = app.findCollectionByNameOrId('groups')

    const links = new Collection({
      type: 'base',
      name: 'drive_links',
      listRule: READ,
      viewRule: READ,
      createRule: WRITE,
      updateRule: WRITE,
      deleteRule: WRITE,
    })
    links.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    links.fields.add(new TextField({ name: 'description', required: true, min: 1, max: 300 }))
    links.fields.add(
      new TextField({ name: 'url', required: true, max: 2000, pattern: '(?i)^https?://\\S+$' }),
    )
    links.fields.add(
      new RelationField({
        name: 'groups',
        required: false,
        minSelect: 0,
        maxSelect: 50,
        cascadeDelete: false,
        collectionId: groups.id,
      }),
    )
    links.fields.add(new NumberField({ name: 'sort_order', required: false }))
    links.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    links.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    links.indexes = ['CREATE INDEX `idx_drive_links_pilgrimage` ON `drive_links` (`pilgrimage`)']
    app.save(links)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('drive_links'))
  },
)
