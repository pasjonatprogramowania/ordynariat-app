import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkChangelog } from '../../../scripts/check-changelog.mjs'

let tmp = ''

afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  tmp = ''
})

function makeRoot(changelog: string) {
  tmp = mkdtempSync(join(tmpdir(), 'check-changelog-'))
  writeFileSync(join(tmp, 'CHANGELOG.md'), changelog)
  return tmp
}

const COMPLETE = `# Changelog\n\n## [0.9.9] — 2026-10-25\n\n### Dodane\n\n- Coś (T-01).\n\n### Migracje i rollback\n\n- Brak migracji.\n`

describe('checkChangelog', () => {
  it('tag bez wpisu daje kod 1', () => {
    const root = makeRoot('# Changelog\n')
    const { exitCode, issues, tagCount } = checkChangelog({ root, tags: ['v0.9.9'] })
    expect(exitCode).toBe(1)
    expect(tagCount).toBe(1)
    expect(issues[0].message).toBe('tag v0.9.9: brak wpisu w CHANGELOG.md')
  })

  it('wpis z inną wersją niż tag daje kod 1', () => {
    const root = makeRoot(COMPLETE)
    const { exitCode } = checkChangelog({ root, tags: ['v1.0.0'] })
    expect(exitCode).toBe(1)
  })

  it('komplet wpisów daje kod 0', () => {
    const root = makeRoot(COMPLETE)
    const { exitCode, issues } = checkChangelog({ root, tags: ['v0.9.9'] })
    expect(exitCode).toBe(0)
    expect(issues).toHaveLength(0)
  })
})
