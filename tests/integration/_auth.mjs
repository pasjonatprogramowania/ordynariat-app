// Logowanie jako zwykły użytkownik przez pełny przepływ OTP
// (rejestracja → kod z mailboxa → auth-with-otp). Zwraca { user, token }.
// Od B-02 serwer limituje auth per IP (`*:auth` 2/3 s), więc przy 429
// czekamy na koniec okna zamiast padać (dotyczy tylko setupu testów;
// testy limitów wołają API wprost i tego helpera nie używają).
async function postAuth(url, body) {
  for (let i = 0; i < 8; i++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (r.status !== 429) return r
    await new Promise((res) => setTimeout(res, 600))
  }
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function loginAs(base, email) {
  const r = await postAuth(`${base}/api/collections/users/request-otp`, { email })
  if (r.status !== 200) throw new Error(`request-otp dla ${email}: ${r.status}`)
  const { otpId } = await r.json()
  // Wysyłka OTP jest asynchroniczna (kod trafia do mailboxa po odpowiedzi HTTP): pomiar lokalny
  // 0,4–2,9 s od startu żądania. Okno 10 s było zbyt ciasne pod obciążeniem (flaky cloudflare-ai, #394).
  const deadline = Date.now() + 30000
  let mb = null
  while (Date.now() < deadline) {
    const lr = await fetch(`${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
    if (lr.status === 200) {
      const box = await lr.json()
      // Przy drugim logowaniu na ten sam adres w skrzynce leży jeszcze poprzedni kod.
      if (box.otpId === otpId) {
        mb = box
        break
      }
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  if (!mb) throw new Error(`brak kodu dla ${email}`)
  const a = await postAuth(`${base}/api/collections/users/auth-with-otp`, {
    otpId,
    password: mb.code,
  })
  if (a.status !== 200) throw new Error(`auth-with-otp dla ${email}: ${a.status}`)
  const auth = await a.json()
  return { user: auth.record, token: auth.token }
}

export async function superToken(base, email, password) {
  const r = await postAuth(`${base}/api/collections/_superusers/auth-with-password`, {
    identity: email || process.env.PB_ADMIN_EMAIL || 'admin@example.com',
    password: password || process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
  })
  if (r.status !== 200) throw new Error(`auth superusera: ${r.status}`)
  return (await r.json()).token
}

export const uid = () => `${Date.now().toString(36)}${process.pid.toString(36)}`

export async function makePilgrimageApi(base, token, overrides = {}) {
  const r = await fetch(`${base}/api/collections/pilgrimages/records`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Pielgrzymka testowa',
      slug: `t-${uid()}`,
      edition: 2026,
      start_date: '2026-08-15 06:00:00.000Z',
      end_date: '2026-08-20 18:00:00.000Z',
      status: 'published',
      enrollment_open: true,
      collect_pesel: true,
      retention_months: 12,
      ...overrides,
    }),
  })
  if (r.status !== 200) throw new Error(`makePilgrimage: ${r.status} ${await r.text()}`)
  return r.json()
}
