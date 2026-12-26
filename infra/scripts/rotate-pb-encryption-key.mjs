// Przeszyfrowanie ustawień PocketBase nowym kluczem (#697). Uruchamiane przy
// ZATRZYMANYM API, w kontenerze api; pełna procedura: docs/architecture/sekrety.md § 4.2.
// PB_ENCRYPTION_KEY = obecny klucz, PB_ENCRYPTION_KEY_NEW = nowy.
// Wycofanie to to samo polecenie z zamienionymi kluczami.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const NONCE = 12
const TAG = 16

function key(name) {
  const value = process.env[name] ?? ''
  if (Buffer.byteLength(value) !== 32) throw new Error(`${name} musi mieć dokładnie 32 znaki.`)
  return Buffer.from(value)
}

/** Format PocketBase (Go `cipher.GCM`): base64(nonce + szyfrogram + tag). */
function decrypt(text, secret) {
  const data = Buffer.from(text, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, NONCE), { authTagLength: TAG })
  decipher.setAuthTag(data.subarray(-TAG))
  return Buffer.concat([decipher.update(data.subarray(NONCE, -TAG)), decipher.final()])
}

function encrypt(plain, secret) {
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', secret, nonce)
  return Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString('base64')
}

function rotate() {
  const oldKey = key('PB_ENCRYPTION_KEY')
  const newKey = key('PB_ENCRYPTION_KEY_NEW')
  if (oldKey.equals(newKey)) throw new Error('Nowy klucz jest taki sam jak obecny.')

  const db = new DatabaseSync(process.env.PB_DB || '/pb/pb_data/data.db')
  try {
    const row = db.prepare("SELECT value FROM _params WHERE id = 'settings'").get()
    if (!row) throw new Error('Brak wiersza settings w bazie.')
    const stored = String(row.value)
    if (stored.startsWith('{')) throw new Error('Ustawienia w bazie nie są zaszyfrowane.')
    let plain
    try {
      plain = decrypt(stored, oldKey)
    } catch {
      throw new Error('PB_ENCRYPTION_KEY nie pasuje do ustawień w bazie.')
    }
    JSON.parse(plain.toString('utf8'))
    db.prepare("UPDATE _params SET value = ? WHERE id = 'settings'").run(encrypt(plain, newKey))
  } finally {
    db.close()
  }
}

try {
  rotate()
  console.log('Ustawienia zaszyfrowane nowym kluczem. Teraz wpisz go do .env i uruchom api.')
} catch (error) {
  console.error(`BŁĄD: ${error.message} Baza bez zmian.`)
  process.exitCode = 1
}
