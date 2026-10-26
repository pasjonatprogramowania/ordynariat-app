import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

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
    return /\.(ts|vue|css|html)$/.test(entry.name) ? [path] : []
  })

const FORBIDDEN = ['fonts.googleapis.com', 'fonts.gstatic.com']

describe('brak zależności od Google Fonts', () => {
  it('index.html i źródła nie odwołują się do domen Google', () => {
    const root = webRoot()
    const files = [resolve(root, 'index.html'), ...sourceFiles(join(root, 'src'))]

    const offenders = files.filter((file) => {
      const content = readFileSync(file, 'utf8')
      return FORBIDDEN.some((needle) => content.includes(needle))
    })

    expect(offenders).toEqual([])
  })
})
