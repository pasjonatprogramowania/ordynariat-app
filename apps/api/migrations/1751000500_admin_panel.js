// Migracja: rozszerzenia panelu organizatora (Z-12 / E3-06..E3-14).
//
// 1. `users.listRule`/`viewRule` dopuszczaja role `admin` - bez tego ekran
//    "Uzytkownicy" nie moze w ogole odczytac kont (dotad admin widzial tylko
//    siebie). Zapis rol i e-maila juz dopuszczal admin w 1751000400.
// 2. `participants.consent_source` - rozroznienie zgody z formularza (`web`)
//    od zgody papierowej wprowadzonej przez organizatora (`paper`).
// 3. `participants.deletion_requested_at` - znacznik wniosku o usuniecie danych
//    (30 dni, ADR-0010 § 5).
// 4. `access_logs.action` - pelny slownik akcji panelu; dotad kolumna znala
//    tylko cztery akcje dostepu do uczestnikow.
// 5. `access_logs.details` - krotki, zanonimizowany opis operacji (np. cel
//    eksportu); zakaz pelnych adresow e-mail (ADR-0010 § 9).
// 6. Indeks na `access_logs.action` - filtry w widoku logow (E3-12).
const ACCESS_LOG_ACTIONS = [
  'list_participants',
  'view_participant',
  'update_participant',
  'export_participants',
  'delete_data',
  'create_pilgrimage',
  'update_pilgrimage',
  'archive_pilgrimage',
  'remove_pilgrimage',
  'create_group',
  'update_group',
  'remove_group',
  'assign_group',
  'create_song',
  'update_song',
  'remove_song',
  'create_prayer',
  'update_prayer',
  'remove_prayer',
  'create_day',
  'update_day',
  'remove_day',
  'create_event',
  'update_event',
  'remove_event',
  'publish_plan',
  'create_map_point',
  'update_map_point',
  'remove_map_point',
  'grant_role',
  'revoke_role',
  'change_email',
  'export_consents',
  'create_consent',
  'request_deletion',
  'access_log.view',
]

const LEGACY_ACTIONS = ['list_participants', 'view_participant', 'export_participants', 'delete_data']

migrate(
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    const participantFields = participants.fields.fieldNames()
    if (participantFields.indexOf('consent_source') === -1) {
      participants.fields.add(
        new SelectField({
          name: 'consent_source',
          required: false,
          maxSelect: 1,
          values: ['web', 'paper'],
        }),
      )
    }
    if (participantFields.indexOf('deletion_requested_at') === -1) {
      participants.fields.add(new DateField({ name: 'deletion_requested_at', required: false }))
    }
    participants.indexes = [
      ...participants.indexes,
      'CREATE INDEX `idx_participants_deletion_requested` ON `participants` (`deletion_requested_at`)',
    ]
    app.save(participants)

    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = ACCESS_LOG_ACTIONS
    if (accessLogs.fields.fieldNames().indexOf('details') === -1) {
      accessLogs.fields.add(new TextField({ name: 'details', required: false, max: 300 }))
    }
    accessLogs.indexes = [
      ...accessLogs.indexes,
      'CREATE INDEX `idx_access_logs_action` ON `access_logs` (`action`)',
    ]
    app.save(accessLogs)

    const users = app.findCollectionByNameOrId('users')
    users.listRule = 'id = @request.auth.id || @request.auth.role = "admin"'
    users.viewRule = 'id = @request.auth.id || @request.auth.role = "admin"'
    app.save(users)
  },
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    for (const name of ['consent_source', 'deletion_requested_at']) {
      if (participants.fields.fieldNames().indexOf(name) !== -1) {
        participants.fields.removeByName(name)
      }
    }
    participants.indexes = participants.indexes.filter(
      (index) => index.indexOf('idx_participants_deletion_requested') === -1,
    )
    app.save(participants)

    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = LEGACY_ACTIONS
    if (accessLogs.fields.fieldNames().indexOf('details') !== -1) {
      accessLogs.fields.removeByName('details')
    }
    accessLogs.indexes = accessLogs.indexes.filter((index) => index.indexOf('idx_access_logs_action') === -1)
    app.save(accessLogs)

    const users = app.findCollectionByNameOrId('users')
    users.listRule = 'id = @request.auth.id'
    users.viewRule = 'id = @request.auth.id'
    app.save(users)
  },
)
