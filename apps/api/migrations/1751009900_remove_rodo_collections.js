// ADR-0092 (#508): usunięcie zbiorów RODO bez celu przy lekkiej retencji (ADR-0085).
// `up` usuwa kolekcje data_requests, deletion_tokens, retention_reports
// i pole participants.consent_ip_hash RAZEM Z DANYMI (zgoda właściciela 2026-12-14).
// `down` odtwarza wyłącznie schemat (pola, indeksy, reguły) - bez danych.
const SUPER = '@request.auth.is_superadmin = true'
const DATA_REQUEST_ADMIN =
  '@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "" && user.assigned_pilgrimage = @request.auth.assigned_pilgrimage'

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const deletionTokens = app.findCollectionByNameOrId('deletion_tokens')
    app.delete(deletionTokens)
    const dataRequests = app.findCollectionByNameOrId('data_requests')
    app.delete(dataRequests)
    const retentionReports = app.findCollectionByNameOrId('retention_reports')
    app.delete(retentionReports)
    const participants = app.findCollectionByNameOrId('participants')
    participants.fields.removeByName('consent_ip_hash')
    app.save(participants)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')

    const reports = new Collection({
      type: 'base',
      name: 'retention_reports',
      listRule: SUPER,
      viewRule: SUPER,
      createRule: null,
      updateRule: SUPER,
      deleteRule: null,
    })
    reports.fields.add(new TextField({ name: 'scope_hash', required: true, max: 128 }))
    reports.fields.add(new DateField({ name: 'planned_for', required: true }))
    reports.fields.add(new NumberField({ name: 'record_count', required: false }))
    reports.fields.add(new NumberField({ name: 'anonymized_count', required: false }))
    reports.fields.add(new JSONField({ name: 'scope_json', required: true, maxSize: 2000000 }))
    reports.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['planned', 'approved', 'executed', 'cancelled'],
      }),
    )
    reports.fields.add(new DateField({ name: 'executed_at', required: false }))
    reports.fields.add(new TextField({ name: 'executed_by', required: false, max: 60 }))
    reports.indexes = [
      'CREATE UNIQUE INDEX `idx_retention_reports_hash` ON `retention_reports` (`scope_hash`)',
      'CREATE INDEX `idx_retention_reports_planned` ON `retention_reports` (`planned_for`)',
      'CREATE INDEX `idx_retention_reports_status` ON `retention_reports` (`status`)',
    ]
    withTimestamps(reports)
    app.save(reports)

    const requests = new Collection({
      type: 'base',
      name: 'data_requests',
      listRule: `${SUPER} || (${DATA_REQUEST_ADMIN})`,
      viewRule: `${SUPER} || user = @request.auth.id || (${DATA_REQUEST_ADMIN})`,
      createRule: null,
      updateRule: `${SUPER} || (${DATA_REQUEST_ADMIN})`,
      deleteRule: null,
    })
    requests.fields.add(
      new RelationField({
        name: 'user',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    requests.fields.add(
      new SelectField({
        name: 'kind',
        required: true,
        maxSelect: 1,
        values: ['access', 'rectification', 'export', 'erasure', 'restriction', 'objection'],
      }),
    )
    requests.fields.add(new DateField({ name: 'received_at', required: true }))
    requests.fields.add(new DateField({ name: 'due_at', required: true }))
    requests.fields.add(
      new SelectField({ name: 'status', required: true, maxSelect: 1, values: ['open', 'done', 'overdue'] }),
    )
    requests.fields.add(new URLField({ name: 'evidence_url', required: false }))
    requests.fields.add(new TextField({ name: 'notes', required: false, max: 1000 }))
    requests.indexes = [
      'CREATE INDEX `idx_data_requests_status_due` ON `data_requests` (`status`, `due_at`)',
      'CREATE INDEX `idx_data_requests_user` ON `data_requests` (`user`)',
    ]
    withTimestamps(requests)
    app.save(requests)

    const tokens = new Collection({
      type: 'base',
      name: 'deletion_tokens',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    tokens.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    tokens.fields.add(new TextField({ name: 'token_hash', required: true, max: 128 }))
    tokens.fields.add(new TextField({ name: 'code_hash', required: true, max: 128 }))
    tokens.fields.add(new DateField({ name: 'expires_at', required: true }))
    tokens.fields.add(new NumberField({ name: 'attempts', required: false }))
    tokens.fields.add(new BoolField({ name: 'confirmed', required: false }))
    tokens.indexes = [
      'CREATE UNIQUE INDEX `idx_deletion_tokens_hash` ON `deletion_tokens` (`token_hash`)',
      'CREATE INDEX `idx_deletion_tokens_user` ON `deletion_tokens` (`user`)',
    ]
    withTimestamps(tokens)
    app.save(tokens)

    const participants = app.findCollectionByNameOrId('participants')
    if (!participants.fields.getByName('consent_ip_hash')) {
      // Tylko skrót adresu IP - nigdy pełny adres (ADR-0010 § 3).
      participants.fields.add(new TextField({ name: 'consent_ip_hash', required: false, max: 128 }))
      app.save(participants)
    }
  },
)
