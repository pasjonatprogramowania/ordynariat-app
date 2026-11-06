// S-09: konto techniczne workera push w dedykowanej kolekcji `push_worker`.
// Uruchamiane przez docker-entrypoint.sh po migracjach, gdy ustawiono
// PB_WORKER_EMAIL i PB_WORKER_PASSWORD. Idempotentne: zmiana hasła w .env
// i restart API rotuje poświadczenie. Hasła nie trafiają do logów.
const BASE = process.env.PB_URL || 'http://127.0.0.1:8090'
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD
const WORKER_EMAIL = process.env.PB_WORKER_EMAIL
const WORKER_PASSWORD = process.env.PB_WORKER_PASSWORD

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

async function main() {
  if (!WORKER_EMAIL && !WORKER_PASSWORD) {
    console.log('[worker] brak PB_WORKER_EMAIL/PB_WORKER_PASSWORD — pomijam konto techniczne.')
    return
  }
  if (!WORKER_EMAIL || !WORKER_PASSWORD) {
    throw new Error('PB_WORKER_EMAIL i PB_WORKER_PASSWORD muszą być ustawione razem')
  }
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('brak PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD do założenia konta workera')
  }

  const token = await adminToken()
  const email = escapeFilter(WORKER_EMAIL)
  const found = await request(
    `/api/collections/push_worker/records?filter=${encodeURIComponent(`email = "${email}"`)}&perPage=1`,
    'GET',
    token,
  )
  const existing = found.items?.[0]
  const body = {
    email: WORKER_EMAIL,
    password: WORKER_PASSWORD,
    passwordConfirm: WORKER_PASSWORD,
    verified: true,
  }
  if (existing) {
    await request(`/api/collections/push_worker/records/${existing.id}`, 'PATCH', token, body)
    console.log('[worker] konto push_worker zaktualizowane (rotacja hasła).')
  } else {
    await request('/api/collections/push_worker/records', 'POST', token, body)
    console.log('[worker] konto push_worker utworzone.')
  }
}

main().catch((error) => {
  console.error(`[worker] BŁĄD: ${error.message}`)
  process.exit(1)
})
