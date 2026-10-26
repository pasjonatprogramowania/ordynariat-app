import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSecrets } from '../../scripts/check-secrets.mjs'

const doc = '| `SMTP_PASSWORD` | x |\n| `MAIL_API_KEY` | x |\n'

test('check-secrets: poprawny inwentarz przechodzi', () => {
  const result = checkSecrets({
    envText: 'SMTP_PASSWORD=ZMIEŃ-MNIE\nMAIL_API_KEY=\n',
    secretsDoc: doc,
    hasEnvFile: false,
    workflows: [],
  })
  assert.equal(result.ok, true, result.violations.join('\n'))
})

test('check-secrets: klucz bez wiersza w inwentarzu failuje', () => {
  const result = checkSecrets({
    envText: 'SMTP_PASSWORD=\nNOWY_TOKEN=\n',
    secretsDoc: doc,
    hasEnvFile: false,
    workflows: [],
  })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /NOWY_TOKEN/)
})

test('check-secrets: wartość wyglądająca na sekret failuje', () => {
  const result = checkSecrets({
    envText: 'SMTP_PASSWORD=abcdefghijklmnopqrstuvwxyz\n',
    secretsDoc: doc,
    hasEnvFile: false,
    workflows: [],
  })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /wygląda na sekret/)
})

test('check-secrets: ścieżki backupu nie są traktowane jak sekrety', () => {
  const result = checkSecrets({
    envText: 'BACKUP_DEST=/var/backups/ordynariat\nBACKUP_AGE_RECIPIENT=infra/age/recipient.txt\n',
    secretsDoc: '',
    hasEnvFile: false,
    workflows: [],
  })
  assert.equal(result.ok, true, result.violations.join('\n'))
})

test('check-secrets: echo z sekretem w workflow failuje', () => {
  const result = checkSecrets({
    envText: '',
    secretsDoc: '',
    hasEnvFile: false,
    workflows: [
      {
        path: '.github/workflows/x.yml',
        content: 'run: echo ${{ secrets.X }}\n',
      },
    ],
  })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /echo z sekretem/)
})
