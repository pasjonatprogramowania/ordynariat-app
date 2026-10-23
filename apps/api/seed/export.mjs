// B-14: eksport treści do JSON (bez danych osobowych).
// Uruchomienie: node apps/api/seed/export.mjs [--out katalog]
// Domyślnie: wszystko poza users/participants/access_logs/email_messages/push_subscriptions.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const OUT = process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : join(process.cwd(), 'seed-export')
const INCLUDE_PERSONAL = process.argv.includes('--include-personal')

const PUBLIC = ['pilgrimages', 'groups', 'songs', 'prayers', 'plan_days', 'events', 'map_points']
const PERSONAL = [
  'users',
  'participants',
  'favorites',
  'user_points',
  'access_logs',
  'email_messages',
  'push_subscriptions',
]

async function main() {
  const email = process.env.PB_ADMIN_EMAIL
  const password = process.env.PB_ADMIN_PASSWORD
  if (!email || !password) {
    console.error('BŁĄD: ustaw PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD.')
    process.exit(1)
  }
  const auth = await (
    await fetch(`${BASE}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: email, password }),
    })
  ).json()
  if (!auth.token) {
    console.error('BŁĄD: logowanie superusera nieudane.')
    process.exit(1)
  }
  mkdirSync(OUT, { recursive: true })
  const cols = INCLUDE_PERSONAL ? [...PUBLIC, ...PERSONAL] : PUBLIC
  for (const c of cols) {
    const all = []
    let page = 1
    for (;;) {
      const r = await fetch(`${BASE}/api/collections/${c}/records?perPage=200&page=${page}`, {
        headers: { Authorization: auth.token },
      })
      if (r.status !== 200) throw new Error(`${c}: ${r.status}`)
      const body = await r.json()
      all.push(...body.items)
      if (body.items.length < 200) break
      page++
    }
    writeFileSync(join(OUT, `${c}.json`), JSON.stringify(all, null, 2))
    console.log(`${c}: ${all.length}`)
  }
  console.log(`OK: eksport w ${OUT}${INCLUDE_PERSONAL ? ' (Z danymi osobowymi — chroń pliki!)' : ''}`)
}

main().catch((err) => {
  console.error(`BŁĄD eksportu: ${err.message || err}`)
  process.exit(1)
})
