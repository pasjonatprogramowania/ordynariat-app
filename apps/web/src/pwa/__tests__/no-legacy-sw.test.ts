import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Katalog aplikacji web - działa z katalogu pakietu i z root runnera. */
const webRoot = (): string => {
  for (const start of [process.cwd(), join(process.cwd(), 'apps', 'web')]) {
    let dir = start
    while (dir !== dirname(dir)) {
      if (existsSync(join(dir, 'index.html')) && existsSync(join(dir, 'vite.config.ts'))) return dir
      dir = dirname(dir)
    }
  }
  return process.cwd()
}

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(join(dir, entry.name))
    const path = join(dir, entry.name)
    return /\.(ts|vue|css)$/.test(entry.name) ? [path] : []
  })

describe('brak ręcznego service workera', () => {
  it('public/sw.js i stary manifest nie istnieją', () => {
    const root = webRoot()

    expect(existsSync(join(root, 'public', 'sw.js'))).toBe(false)
    expect(existsSync(join(root, 'public', 'manifest.webmanifest'))).toBe(false)
  })

  it('w źródłach nie ma znacznika starego cache `pielgrzym-v2`', () => {
    const offenders = sourceFiles(join(webRoot(), 'src')).filter((file) =>
      readFileSync(file, 'utf8').includes('pielgrzym-v2'),
    )

    expect(offenders).toEqual([])
  })
})
