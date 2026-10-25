import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkRodo } from '../../scripts/check-rodo.mjs'

const rodo = (overrides = '') => `
## 1. Role
## 2. Rejestr
| # | Cel | Osoby | Dane | Podstawa prawna | Odbiorcy | Retencja |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | zapis | pielgrzymi | \`users\` | zgoda | organizator | 12 mies. |
${overrides}
## 3. Minimalizacja
## 4. Zgody
## 5. Retencja
## 6. Prawa
## 7. Bezpieczeństwo
## 8. Ryzyko
## 9. Transfer
BLOKADA PRODUKCJI R-10
## 10. Incydenty
## 11. Powiązane
## 12. Rejestr zmian
`

const model = '### 3.1 `users` (typ: auth)\n'
const epics = '## R-01 test\n## R-10 test\n'

test('check-rodo: poprawny dokument przechodzi', () => {
  const result = checkRodo({ rodoText: rodo(), modelText: model, epicTexts: epics })
  assert.equal(result.ok, true, result.violations.join('\n'))
  assert.equal(result.stats.sections, 12)
})

test('check-rodo: pusta podstawa prawna failuje', () => {
  const result = checkRodo({
    rodoText: rodo().replace('| zgoda | organizator', '| — | organizator'),
    modelText: model,
    epicTexts: epics,
  })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /podstawa prawna/)
})

test('check-rodo: nieistniejące ID failuje', () => {
  const result = checkRodo({ rodoText: `${rodo()}\nX-99`, modelText: model, epicTexts: epics })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /X-99/)
})

test('check-rodo: brak kolekcji z modelu failuje', () => {
  const result = checkRodo({
    rodoText: rodo(),
    modelText: '### 3.1 `users`\n### 3.2 `participants`\n',
    epicTexts: epics,
  })
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /participants/)
})
