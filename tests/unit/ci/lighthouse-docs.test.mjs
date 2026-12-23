// Dokumentacja wydajności musi wymieniać dokładnie te trasy, które mierzy Lighthouse (#393).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DOC_PATH = join(ROOT, 'docs', 'architecture', 'wydajnosc.md')
const CONFIG_PATH = join(ROOT, 'tests', 'lighthouse', 'lighthouserc.json')
const BASELINE_PATH = join(ROOT, 'tests', 'lighthouse', 'baseline.json')
const MARKER = '<!-- lighthouse-routes -->'
const ROUTE_CODE_RE = /`(\/[^`\s]*)`/g

const readDoc = () => readFileSync(DOC_PATH, 'utf8')
const configPathnames = () => {
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  return config.ci.collect.url.map((url) => new URL(url).pathname).sort()
}

test('dokument wymienia trasy mierzone w lighthouserc.json', () => {
  const doc = readDoc()
  const parts = doc.split(MARKER)
  assert.equal(parts.length - 1, 1, `dokument musi mieć dokładnie jeden znacznik ${MARKER}`)

  const paragraphMatch = parts[1].match(/^\r?\n([^\r\n][\s\S]*?)(?:\r?\n\s*\r?\n|$)/)
  assert.ok(paragraphMatch, `${MARKER} musi stać bezpośrednio przed akapitem`)

  const paragraph = paragraphMatch[1].replace(/\s+/g, ' ').trim()
  const routeSentences = paragraph
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => [...sentence.matchAll(ROUTE_CODE_RE)].map((match) => match[1]))
    .filter((routes) => routes.length > 0)

  assert.equal(routeSentences.length, 1, 'akapit po znaczniku musi mieć jedno zdanie z trasami')
  assert.deepEqual(routeSentences[0].sort(), configPathnames())
})

test('każda trasa z baseline.json jest mierzona w lighthouserc.json', () => {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const configured = new Set(configPathnames())
  const keys = Object.keys(baseline.routes ?? {})
  assert.ok(keys.length > 0, 'baseline.json musi mieć co najmniej jedną trasę')
  for (const route of keys) {
    assert.ok(configured.has(route), `baseline.json ma trasę spoza lighthouserc.json: ${route}`)
  }
})

test('dokument mówi, które trasy są porównywane z baseline.json', () => {
  const { routes } = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const sentence = readDoc().split('<!-- lighthouse-baseline -->')[1]?.split('.')[0] ?? ''
  const named = [...sentence.matchAll(ROUTE_CODE_RE)].map((match) => match[1])
  assert.deepEqual(named.sort(), Object.keys(routes).sort())
})
