# infra/caddy — reverse proxy (jeden adres dla web, admin i API)

`Caddyfile` jest **wspolny dla local i produkcji** (ADR-0007 pkt 3) — roznice
wylacznie przez zmienne srodowiskowe (`APP_ADDRESS`, `CADDY_EMAIL`).
Weryfikacja skladni: `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile`.

## Routing

| Sciezka    | Cel                        | Uwagi                                                    |
| ---------- | -------------------------- | -------------------------------------------------------- |
| `/healthz` | `respond 200`              | healthcheck compose i smoke testu, nie zalezy od bazy    |
| `/_/*`     | `respond 404`              | panel diagnostyczny PocketBase zablokowany (patrz nizej) |
| `/api/*`   | `reverse_proxy api:8090`   | nigdy nie zwraca HTML                                    |
| `/admin/*` | `reverse_proxy admin:8080` | **bez stripowania prefiksu** (patrz nizej)               |
| reszta     | `reverse_proxy web:8080`   | fallback SPA robi nginx w obrazie web                    |

## Kolejnosc blokow `handle`

Bloki szczegolowe (`/api/*`, `/admin/*`) **musia** byc przed ogolnym (`handle`
bez matchera). Caddy wybiera pierwszy pasujacy blok — odwrocona kolejnosc
sprawilaby, ze zadanie do `/api/nie-ma-takiej` zwrociloby `index.html`
zamiast bledu JSON z API. Test negatywny w D-04 pilnuje tej kolejnosci.

## Blokada `/_/`

Panel `/_/` PocketBase to **panel diagnostyczny, nie panel organizatora**
(ADR-0002 pkt 6). Na reverse proxy jest zablokowany (`respond 404`) bez
przekierowania i bez naglowka `Location` — z zewnatrz nie widac, ze panel
istnieje. Test: `GET /_/ → 404` i brak naglowka `Location`.

## Dostep awaryjny (tunnel SSH)

Gdy trzeba zajrzec do `/_/` (np. inspekcja produkcyjnej bazy), nie otwieraj
portu publicznie — zestaw tunel SSH na serwer i wejdz lokalnie:

```bash
ssh -L 8090:127.0.0.1:8090 uzytkownik@serwer
# potem w przegladarce: http://127.0.0.1:8090/_/
```

Tunel omija Caddy i trafia wprost do kontenera `api`. Po zakonczeniu zamknij
sesje SSH — nie zostawiaj tunelu w tle.

## Local vs produkcja

| Aspekt     | Local (`docker-compose.override.yml`)                         | Produkcja (`docker-compose.yml`)                    |
| ---------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Adres      | `APP_ADDRESS=http://localhost`                                | `APP_ADDRESS=https://<domena>` albo sama domena     |
| Porty      | `8080:80`, `8443:443` na hoscie                               | `80:80`, `443:443`                                  |
| Certyfikat | wewnetrzny Caddy (lokalny)                                    | ACME (porty 80/443 musza byc otwarte)               |
| Wejscie    | `http://localhost:8080`, panel `http://localhost:8080/admin/` | `https://<domena>`, panel `https://<domena>/admin/` |

Na produkcji pierwszy start Caddy wymaga otwartych portow 80 i 443
(weryfikacja ACME). Nie testuj konfiguracji na domenie produkcyjnej —
uzyj staging (D-13).

## Dostep z sieci lokalnej (dev)

Stos dev publikuje Caddy na wszystkich interfejsach (`8080:80`), wiec strona
jest osiagalna z telefonu w tej samej sieci pod `http://<IP-komputera>:8080`
(panel: `http://<IP-komputera>:8080/admin/`). IP sprawdzisz przez `ipconfig`.

Build dev ma `VITE_PB_URL=http://localhost:8080`, ale aplikacja podmienia
loopback na origin strony (`apiBaseForPage` w `packages/shared`), wiec nie
trzeba znac IP przed budowaniem — wystarczy `npm run docker:up`.
`npm run dev -- --host` (Vite bez Caddy) nadal wymaga
`VITE_PB_URL=http://<IP>:8090`, bo Vite nie proxuje `/api`.

Jesli inne urzadzenie nie laczy, sprawdz profil sieci i regule zapory:

```powershell
Get-NetConnectionProfile   # siec musi byc w profilu Private
New-NetFirewallRule -DisplayName "Ordynariat dev 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private
```

Ograniczenie: `http://<IP>` nie jest secure context, wiec service worker
(offline) i push nie zarejestruja sie. Pelne PWA wymaga HTTPS — domena albo
Caddy z `tls internal` i zaakceptowanym certyfikatem na urzadzeniu.

## Staging: Basic Auth

Na stagingu katalog `/etc/caddy/extra/` zawiera `staging.caddy` (montuje go
`docker-compose.staging.yml` z D-13): caly serwis jest za `basic_auth`, a
odpowiedzi maja `X-Robots-Tag: noindex, nofollow`. Zmienne
`STAGING_BASIC_AUTH_USER` / `STAGING_BASIC_AUTH_HASH` ida ze srodowiska —
hash nigdy nie trafia do repozytorium.

## Jak dodac nowa aplikacje

1. Dodaj usluge do `infra/docker/docker-compose.yml` z healthcheckiem na
   `/healthz` i `depends_on` w `caddy` (warunek `service_healthy`).
2. W `Caddyfile` dodaj blok `handle /nowa/* { reverse_proxy nowa:8080 }`
   **przed** ogolnym `handle` (kolejnosc decyduje).
3. Serwuj pod wlasnym prefiksem jak admin (bez stripowania) albo pod domena —
   nie mieszaj obu wariantow w jednym bloku.
4. Dopisz wiersz do tabeli routingu powyzej i test D-04 (fallback SPA + brak HTML z API).
