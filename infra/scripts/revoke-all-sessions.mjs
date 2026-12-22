// Unieważnienie wszystkich sesji (#739): nowy tokenKey dla każdego rekordu kolekcji
// auth `users`, `_superusers`, `push_worker` i `media_worker`. Uruchamiane przy
// ZATRZYMANYM API, w kontenerze api; pełna procedura: docs/architecture/sekrety.md § 4.3.
// Tokeny PocketBase są podpisane kluczem rekordu, więc stare tokeny dostają 401,
// a logowanie nowym kodem OTP nadal działa.
// Konta techniczne `push_worker` i `media_worker` też mają tokeny (tokenKey w bazie),
// więc skrypt unieważnia ich sesje razem z pozostałymi kolekcjami auth.
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const COLLECTIONS = ['users', '_superusers', 'push_worker', 'media_worker']

function revoke(db) {
  const missing = COLLECTIONS.filter(
    (name) => !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  )
  if (missing.length > 0) throw new Error(`Brak tabel: ${missing.join(', ')}.`)

  const counts = {}
  db.exec('BEGIN')
  try {
    for (const name of COLLECTIONS) {
      // randomblob liczy się raz na wiersz, więc każdy rekord dostaje inną wartość.
      counts[name] = db.prepare(`UPDATE ${name} SET tokenKey = lower(hex(randomblob(25)))`).run().changes
    }
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // SQLite mógł już sam wycofać transakcję; ważniejszy jest pierwotny błąd.
    }
    throw error
  }
  return counts
}

try {
  const file = process.env.PB_DB || '/pb/pb_data/data.db'
  // DatabaseSync tworzy brakujący plik, więc sprawdzamy przed otwarciem.
  if (!existsSync(file)) throw new Error(`Nie ma pliku bazy: ${file}.`)
  const db = new DatabaseSync(file)
  try {
    const counts = revoke(db)
    console.log(
      `Unieważniono sesje: users ${counts.users}, _superusers ${counts._superusers}, push_worker ${counts.push_worker}, media_worker ${counts.media_worker}. Teraz uruchom api.`,
    )
  } finally {
    db.close()
  }
} catch (error) {
  console.error(`BŁĄD: ${error.message} Baza bez zmian.`)
  process.exitCode = 1
}
