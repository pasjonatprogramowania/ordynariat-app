// Skille z `.agents/skills` mają identyczne kopie w `.claude/skills` (Claude Code
// nie czyta `.agents`). Kopie bez linków symbolicznych, więc rozjazd łapie ten test.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

for (const skill of readdirSync(new URL('.agents/skills/', root))) {
  test(`skill ${skill}: kopia w .claude/skills jest identyczna`, () => {
    assert.equal(read(`.claude/skills/${skill}/SKILL.md`), read(`.agents/skills/${skill}/SKILL.md`))
  })
}
