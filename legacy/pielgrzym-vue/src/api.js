// Cienki klient HTTP z twardym limitem czasu — fetch nigdy nie blokuje UI.
// Dane startowe pochodzą z localStorage/bundla (store), to jest tylko odświeżenie w tle.
// Kształt odpowiedzi API = 1:1 jak src/data/*.json.
const API = import.meta.env.VITE_API_URL
const TIMEOUT = 2500

export async function fetchRemote(path) {
  if (!API) throw new Error('no api')
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), TIMEOUT)
  try {
    const r = await fetch(`${API}${path}`, { signal: c.signal })
    if (!r.ok) throw new Error('http ' + r.status)
    return await r.json()
  } finally {
    clearTimeout(t)
  }
}
