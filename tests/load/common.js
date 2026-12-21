// Wspólne progi SLA i pomocniki scenariuszy k6 (ADR-0111, issue #558).
import { Counter } from 'k6/metrics'

// Progi bramki pass/fail: percentyle czasu odpowiedzi, odsetek błędów i zero 5xx.
export const SLA_THRESHOLDS = {
  http_req_duration: ['p(95)<500', 'p(99)<1000'],
  http_req_failed: ['rate<0.01'],
  server_errors_5xx: ['count==0'],
}

export const serverErrors5xx = new Counter('server_errors_5xx')

// Adres stosu testowego bez końcowego ukośnika; domyślnie lokalny Caddy.
export function baseUrl() {
  return (__ENV.BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')
}

// Zapisz odpowiedź 5xx do metryki progowej (4xx to błąd danych, nie serwera).
export function recordStatus(res) {
  if (res.status >= 500) serverErrors5xx.add(1)
}

// Publiczne kolekcje czytane przez pielgrzyma; pgId zawęża je do pielgrzymki.
export function publicEndpoints(pgId) {
  const collections = ['plan_days', 'events', 'songs', 'prayers', 'map_points', 'news']
  const filter = pgId ? `&filter=${encodeURIComponent(`pilgrimage = "${pgId}"`)}` : ''
  return collections.map((name) => ({
    name,
    url: `${baseUrl()}/api/collections/${name}/records?perPage=50${filter}`,
  }))
}
