import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Szuka katalogu repozytorium (tego z `packages/shared`) w górę od katalogu roboczego. */
const repoRoot = (): string => {
  let dir = process.cwd()
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'packages', 'shared'))) return dir
    dir = dirname(dir)
  }
  return process.cwd()
}

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })

/** Usuwa komentarze i literały, żeby szukać `any` tylko w kodzie. */
const codeOnly = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')

describe('brak `any` w warstwie danych', () => {
  it('pakiety shared i api-client nie używają typu `any`', () => {
    const root = repoRoot()
    const files = [
      ...sourceFiles(join(root, 'packages/shared/src')),
      ...sourceFiles(join(root, 'packages/api-client/src')),
    ]

    expect(files.length).toBeGreaterThan(0)

    const offenders: string[] = []
    for (const file of files) {
      if (/\bany\b/.test(codeOnly(readFileSync(file, 'utf8')))) offenders.push(file)
    }

    expect(offenders).toEqual([])
  })
})
