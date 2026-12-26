import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Kopiuje dokumenty do `apps/web/public`; brak źródła to tylko ostrzeżenie. */
export const syncDocuments = ({ source, target }) => {
  if (!existsSync(source)) {
    console.warn(`documents: brak ${source} - pomijam`)
    return false
  }

  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  cpSync(source, target, { recursive: true })
  console.log(`documents: ${source} -> ${target}`)
  return true
}

const main = () => {
  syncDocuments({
    source: join(root, 'docs', 'to_display'),
    target: join(root, 'apps', 'web', 'public', 'documents'),
  })
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
