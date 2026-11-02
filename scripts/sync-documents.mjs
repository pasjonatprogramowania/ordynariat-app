import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'docs', 'to_display')
const target = join(root, 'apps', 'web', 'public', 'documents')

if (!existsSync(source)) {
  console.warn(`documents: brak ${source} - pomijam`)
  process.exit(0)
}

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
cpSync(source, target, { recursive: true })
console.log(`documents: ${source} -> ${target}`)
