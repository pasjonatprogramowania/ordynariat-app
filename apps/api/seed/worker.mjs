// S-09: konta techniczne workerów w dedykowanych kolekcjach auth (bez superusera).
// - `push_worker`   z PB_WORKER_EMAIL / PB_WORKER_PASSWORD (ADR-0012),
// - `media_worker`  z PB_MEDIA_WORKER_EMAIL / PB_MEDIA_WORKER_PASSWORD (ADR-0069).
// Uruchamiane przez docker-entrypoint.sh po migracjach, gdy ustawiono którąkolwiek
// parę. Idempotentne: zmiana hasła w .env i restart API rotuje poświadczenie.
// Hasła nie trafiają do logów.
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD

const WORKERS = [
  {
    collection: 'push_worker',
    email: process.env.PB_WORKER_EMAIL,
    password: process.env.PB_WORKER_PASSWORD,
  },
  {
    collection: 'media_worker',
    email: process.env.PB_MEDIA_WORKER_EMAIL,
    password: process.env.PB_MEDIA_WORKER_PASSWORD,
  },
]

async function request(path, method, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`)
  if (res.status === 204) return null
  return res.json()
}

function escapeFilter(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

async function adminToken() {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const auth = await request('/api/collections/_superusers/auth-with-password', 'POST', null, {
        identity: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
      })
      return auth.token
    } catch (error) {
      if (!String(error.message).includes('→ 429') || attempt === 7) throw error
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
  }
}

async function canAuthenticate({ collection, email, password }) {
  try {
    await request(`/api/collections/${collection}/auth-with-password`, 'POST', null, {
      identity: email,
      password,
    })
    return true
  } catch {
    return false
  }
}

/**
 * Zakłada lub rotuje hasło konta workera w jego kolekcji auth.
 * @param {string} token Token superusera.
 * @param {{ collection: string, email?: string, password?: string }} worker
 */
async function ensureAccount(token, { collection, email, password }) {
  if (!email && !password) return
  if (!email || !password) {
    throw new Error(`${collection}: e-mail i hasło muszą być ustawione razem`)
  }
  const found = await request(
    `/api/collections/${collection}/records?filter=${encodeURIComponent(`email = "${escapeFilter(email)}"`)}&perPage=1`,
    'GET',
    token,
  )
  const existing = found.items?.[0]
  if (existing && existing.verified === true && (await canAuthenticate({ collection, email, password }))) {
    console.log(`[worker] konto ${collection} aktualne — bez rotacji hasła.`)
    return
  }
  const body = { email, password, passwordConfirm: password, verified: true }
  if (existing) {
    await request(`/api/collections/${collection}/records/${existing.id}`, 'PATCH', token, body)
    console.log(`[worker] konto ${collection} zaktualizowane (rotacja hasła).`)
  } else {
    await request(`/api/collections/${collection}/records`, 'POST', token, body)
    console.log(`[worker] konto ${collection} utworzone.`)
  }
}

async function main() {
  const configured = WORKERS.filter((worker) => worker.email || worker.password)
  if (configured.length === 0) {
    console.log('[worker] brak PB_WORKER_EMAIL/PB_WORKER_PASSWORD — pomijam konto techniczne.')
    return
  }
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('brak PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD do założenia konta workera')
  }
  const token = await adminToken()
  for (const worker of configured) {
    await ensureAccount(token, worker)
  }
}

main().catch((error) => {
  console.error(`[worker] BŁĄD: ${error.message}`)
  process.exit(1)
})
