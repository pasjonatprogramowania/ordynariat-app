// Migracja: warstwa RODO i bezpieczeństwa (Z-15, R-03/R-04/R-08).
// Kolekcje: retention_reports, security_events, data_requests, deletion_tokens.
// Zmiana: access_logs.action rozszerzona o export_own_data (eksport własnych danych).
// Ustawienia: wbudowany limiter PocketBase włączony (20/h requestOTP, 30/h authWithOTP).
// Wszystkie pola i reguły zgodne z docs/architecture/rodo.md, model-danych.md i E8.
//
// UWAGA: migracja musi przechodzić na CZYSTEJ bazie (runbook § 6).

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')

    // --- retention_reports (R-03) ---------------------------------------
    const reports = new Collection({
      type: 'base',
      name: 'retention_reports',
      listRule: '@request.auth.role = "admin"',
      viewRule: '@request.auth.role = "admin"',
      createRule: null,
      updateRule: '@request.auth.role = "admin"',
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

    // --- security_events (R-08) -----------------------------------------
    const events = new Collection({
      type: 'base',
      name: 'security_events',
      listRule: '@request.auth.role = "admin"',
      viewRule: '@request.auth.role = "admin"',
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    events.fields.add(
      new SelectField({
        name: 'type',
        required: true,
        maxSelect: 1,
        values: ['otp_abuse', 'otp_lockout', 'rate_limit', 'incident'],
      }),
    )
    events.fields.add(new TextField({ name: 'email_masked', required: false, max: 160 }))
    events.fields.add(new TextField({ name: 'ip_hash', required: false, max: 128 }))
    events.fields.add(new NumberField({ name: 'count', required: false }))
    events.fields.add(new NumberField({ name: 'window_seconds', required: false }))
    events.fields.add(new DateField({ name: 'occurred_at', required: true }))
    // Bez kodu OTP, pełnego e-maila i pełnego IP (R-05).
    events.fields.add(new TextField({ name: 'details', required: false, max: 500 }))
    events.indexes = [
      'CREATE INDEX `idx_security_events_type_at` ON `security_events` (`type`, `occurred_at`)',
      'CREATE INDEX `idx_security_events_email` ON `security_events` (`email_masked`)',
    ]
    withTimestamps(events)
    app.save(events)

    // --- data_requests (R-04) -------------------------------------------
    const requests = new Collection({
      type: 'base',
      name: 'data_requests',
      listRule: '@request.auth.role = "admin"',
      viewRule: '@request.auth.role = "admin" || user = @request.auth.id',
      createRule: null,
      updateRule: '@request.auth.role = "admin"',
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
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['open', 'done', 'overdue'],
      }),
    )
    requests.fields.add(new URLField({ name: 'evidence_url', required: false }))
    requests.fields.add(new TextField({ name: 'notes', required: false, max: 1000 }))
    requests.indexes = [
      'CREATE INDEX `idx_data_requests_status_due` ON `data_requests` (`status`, `due_at`)',
      'CREATE INDEX `idx_data_requests_user` ON `data_requests` (`user`)',
    ]
    withTimestamps(requests)
    app.save(requests)

    // --- deletion_tokens (R-04) -----------------------------------------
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

    // --- access_logs: nowa akcja eksportu własnych danych ---------------
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    const nextActions = [...(action.values || [])]
    if (nextActions.indexOf('export_own_data') === -1) nextActions.push('export_own_data')
    action.values = nextActions
    app.save(accessLogs)

    // --- limiter IP (R-08) ----------------------------------------------
    // Ustawienie w migracji, nie w panelu (ADR-0002 pkt 3). Wartości można
    // zmienić wyłącznie nową migracją; hook settings.pb.js tylko je utrwala.
    const settings = app.settings()
    const existingRules = (settings.rateLimits && settings.rateLimits.rules) || []
    const kept = []
    for (const rule of existingRules) {
      const label = String(rule.label || '')
      if (label === '*:requestOTP' || label === '*:authWithOTP') continue
      kept.push({
        label: label,
        audience: rule.audience || '',
        duration: Number(rule.duration) || 0,
        maxRequests: Number(rule.maxRequests) || 0,
      })
    }
    kept.push({ label: '*:requestOTP', audience: '', duration: 3600, maxRequests: 20 })
    kept.push({ label: '*:authWithOTP', audience: '', duration: 3600, maxRequests: 30 })
    settings.rateLimits = {
      enabled: true,
      rules: kept,
      excludedIPs: (settings.rateLimits && settings.rateLimits.excludedIPs) || [],
    }
    app.save(settings)
  },
  (app) => {
    for (const name of ['deletion_tokens', 'data_requests', 'security_events', 'retention_reports']) {
      const collection = app.findCollectionByNameOrId(name)
      app.delete(collection)
    }
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = (action.values || []).filter((value) => value !== 'export_own_data')
    app.save(accessLogs)
    const settings = app.settings()
    settings.rateLimits = { enabled: false, rules: [], excludedIPs: [] }
    app.save(settings)
  },
)
