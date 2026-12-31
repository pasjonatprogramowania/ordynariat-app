// Reguły lintera z instrukcją naprawy (as, porzucony timer, za duży plik).
// API ESLint nie stosuje `eslint-suppressions.json`, więc widzimy surowe zgłoszenia.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

const eslint = new ESLint()

/** Zgłoszenia lintera dla fragmentu kodu pod podaną ścieżką. */
const lint = async (code, filePath = 'packages/shared/src/probe.ts') => {
  const [result] = await eslint.lintText(code, { filePath })
  assert.ok(result, `plik jest ignorowany przez ESLint: ${filePath}`)
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return result.messages
}
const ofRule = (messages, rule) => messages.filter((m) => m.ruleId === `ordynariat/${rule}`)
const vue = (script, template = '<p />') =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n  ${template}\n</template>\n`

const AS = 'no-type-assertion'
const TIMER = 'no-discarded-timer'
const LINES = 'max-lines'
const LOOKBEHIND = 'no-regex-lookbehind'

for (const filePath of [
  'packages/shared/src/probe.ts',
  'packages/ui/src/composables/probe.ts',
  'apps/web/src/stores/probe.ts',
  'apps/admin/src/stores/probe.ts',
]) {
  test(`rzutowanie as jest błędem z instrukcją: ${filePath}`, async () => {
    const [found, ...rest] = ofRule(await lint('export const a = JSON.parse("1") as number\n', filePath), AS)
    assert.equal(rest.length, 0)
    assert.equal(found?.severity, 2)
    assert.match(found.message, /typ źródłowy/)
    assert.match(found.message, /unknown/)
    assert.match(found.message, /zod/)
  })
}

test('rzutowanie: składnia <T>x i as w szablonie Vue też są błędem', async () => {
  assert.equal(ofRule(await lint('export const a = <number>JSON.parse("1")\n'), AS).length, 1)
  const code = vue('const a: unknown = 1', '<p>{{ (a as string).length }}</p>')
  assert.equal(ofRule(await lint(code, 'apps/web/src/views/Probe.vue'), AS).length, 1)
})

test('rzutowanie: as const i satisfies są dozwolone', async () => {
  const code = 'export const a = ["x"] as const\nexport const b = { c: 1 } satisfies object\n'
  assert.deepEqual(ofRule(await lint(code), AS), [])
})

for (const call of [
  'setTimeout(fn, 1)',
  'window.setTimeout(fn, 1)',
  'globalThis.setInterval(fn, 1)',
  'void setInterval(fn, 1)',
  'void new Promise((resolve) => setTimeout(resolve, 1))',
]) {
  test(`porzucony timer jest błędem z instrukcją: ${call}`, async () => {
    const code = vue(`const fn = (): void => {}\n${call}`)
    const [found, ...rest] = ofRule(await lint(code, 'apps/web/src/views/Probe.vue'), TIMER)
    assert.equal(rest.length, 0)
    assert.equal(found?.severity, 2)
    assert.match(found.message, /clearTimeout/)
    assert.match(found.message, /onBeforeUnmount/)
  })
}

test('timer z uchwytem i sprzątaniem jest dozwolony', async () => {
  const code = vue(
    [
      "import { onBeforeUnmount } from 'vue'",
      'const timer = setTimeout(() => {}, 1)',
      'onBeforeUnmount(() => clearTimeout(timer))',
    ].join('\n'),
  )
  assert.deepEqual(await lint(code, 'apps/web/src/views/Probe.vue'), [])
})

test('uchwyt zapisany, ale nigdy nieczytany, łapie no-unused-vars', async () => {
  const code =
    'let timer: unknown\nexport const start = (): void => {\n  timer = setTimeout(() => {}, 1)\n}\n'
  const rules = (await lint(code)).map((m) => m.ruleId)
  assert.deepEqual(rules, ['@typescript-eslint/no-unused-vars'])
})

test('plik ponad 400 linii kodu jest błędem z instrukcją podziału', async () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `export const v${i} = ${i}`).join('\n')
  assert.deepEqual(ofRule(await lint(`${lines(400)}\n`), LINES), [])
  const [found] = ofRule(await lint(`${lines(401)}\n`), LINES)
  assert.equal(found?.severity, 2)
  assert.match(found.message, /401/)
  assert.match(found.message, /400/)
  assert.match(found.message, /composable/)
  // Komentarze i puste linie nie liczą się do limitu (nie karzemy za JSDoc).
  assert.deepEqual(ofRule(await lint(`${'// opis\n\n'.repeat(50)}${lines(400)}\n`), LINES), [])
  // W .vue pomijane są tylko komentarze skryptu; HTML i CSS liczą się jak kod.
  const view = (comment, template) =>
    lint(vue(`${comment}\n${lines(380)}`, template), 'apps/web/src/views/Probe.vue')
  assert.deepEqual(ofRule(await view('// opis\n'.repeat(50), '<p />'), LINES), [])
  assert.equal(ofRule(await view('', `<p />${'\n<!-- opis -->'.repeat(50)}`), LINES).length, 1)
})

test('funkcja oddająca uchwyt timera przez return jest dozwolona', async () => {
  const code = 'export const later = (f: () => void) => {\n  return setTimeout(f, 1)\n}\n'
  assert.deepEqual(ofRule(await lint(code), TIMER), [])
})

test('testy i kod poza web, admin i packages nie są objęte', async () => {
  const code = 'setTimeout(() => {}, 1)\nexport const a = JSON.parse("1") as number\n'
  for (const filePath of [
    'packages/shared/src/probe.test.ts',
    'apps/web/src/views/__tests__/probe.spec.ts',
    'tests/e2e/probe.spec.ts',
  ]) {
    const own = (await lint(code, filePath)).filter((m) => m.ruleId?.startsWith('ordynariat/'))
    assert.deepEqual(own, [], filePath)
  }
})

for (const code of ["'a. B'.split(/(?<=[.]) /)", "'a. B'.split(/(?<![,]) /u)"]) {
  test(`wyrażenie „wstecz” jest błędem z instrukcją: ${code}`, async () => {
    const found = ofRule(await lint(`export const a = ${code}\n`, 'apps/web/src/utils/probe.ts'), LOOKBEHIND)
    assert.equal(found.length, 1)
    assert.equal(found[0].severity, 2)
    assert.match(found[0].message, /iOS 16\.4/)
  })
}

test('nazwane grupy i patrzenie w przód są dozwolone', async () => {
  const code = 'export const a = /(?<rok>\\d+) (?=[A-Z])(?!B)/u\n'
  assert.deepEqual(ofRule(await lint(code), LOOKBEHIND), [])
})
