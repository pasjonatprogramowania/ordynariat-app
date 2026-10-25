import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateExceptions } from '../../scripts/check-audit-exceptions.mjs'
import { validateRegister, validateTemplates } from '../../scripts/check-incident-register.mjs'
import { checkDoc, renderTable } from '../../scripts/dump-rules.mjs'

const now = new Date('2026-10-25T00:00:00.000Z')

test('audit-exceptions: wyjątek bez issue failuje', () => {
  const result = validateExceptions(
    [
      {
        line: 1,
        package: 'x',
        advisory: 'CVE-2026-1',
        reason: 'brak',
        issue: '—',
        expiresAt: '2027-01-01',
        owner: 'x',
      },
    ],
    now,
  )
  assert.equal(result.ok, false)
})

test('audit-exceptions: wyjątek po terminie failuje', () => {
  const result = validateExceptions(
    [
      {
        line: 1,
        package: 'x',
        advisory: 'CVE-2026-1',
        reason: 'brak',
        issue: '#1',
        expiresAt: '2026-01-01',
        owner: 'x',
      },
    ],
    now,
  )
  assert.match(result.violations.join('\n'), /wygasł/)
})

test('incident-register: zgłoszenie bez daty failuje', () => {
  const result = validateRegister(
    [
      {
        line: 1,
        detectedAt: '2026-10-01',
        risk: 'wysokie',
        reportedAt: 'tak',
        closedAt: '2026-10-02',
        remediationIssue: '#1',
      },
    ],
    now,
  )
  assert.equal(result.ok, false)
})

test('incident-register: otwarty >90 dni bez zadania failuje', () => {
  const result = validateRegister(
    [
      {
        line: 1,
        detectedAt: '2026-06-01',
        risk: 'wysokie',
        reportedAt: '2026-06-02',
        closedAt: '',
        remediationIssue: '',
      },
    ],
    now,
  )
  assert.match(result.violations.join('\n'), /90 dni/)
})

test('incident-register: szablony mają wymagane sekcje', () => {
  const result = validateTemplates('docs/architecture/incydenty')
  assert.equal(result.ok, true, result.violations.join('\n'))
})

test('dump-rules: dokument zgodny ze schematem przechodzi', () => {
  const schema = {
    collections: {
      users: {
        listRule: 'id = @request.auth.id',
        viewRule: 'id = @request.auth.id',
        createRule: '',
        updateRule: 'id = @request.auth.id',
        deleteRule: 'id = @request.auth.id',
      },
    },
  }
  const doc = `## 1. Reguły\n${renderTable(schema)}\n\n## 2. Macierz`
  assert.deepEqual(checkDoc(doc, schema), [])
})
