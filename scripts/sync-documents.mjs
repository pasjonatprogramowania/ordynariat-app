import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Kopiuje dokumenty do `apps/web/public`. `requireDocuments` ustawia build
 * mobilny (`REQUIRE_DOCUMENTS=true`) — wtedy brak źródła jest błędem, a nie
 * ostrzeżeniem, żeby APK nie wyszedł bez `www/documents`.
 */
export const syncDocuments = ({ source, target, requireDocuments = false }) => {
  if (!existsSync(source)) {
    if (requireDocuments) {
      throw new Error(
        `documents: brak ${source} - build mobilny wymaga dokumentów. ` +
          'Dodaj docs/to_display albo ustaw MOBILE_REQUIRE_DOCUMENTS=false.',
      )
    }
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
    requireDocuments: process.env.REQUIRE_DOCUMENTS === 'true',
  })
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
