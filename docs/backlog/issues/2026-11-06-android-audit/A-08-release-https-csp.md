# A-08 — Wariant release: HTTPS, cleartext, CSP i allow-intent

- **Typ:** bezpieczeństwo / infra
- **Priorytet:** P1
- **Warstwa:** android, infra, web
- **Zależy od:** -
- **Blokuje:** A-09 (podpis release)
- **Rozmiar:** L
- **Wymaga ADR:** tak — [ADR-0033](../../../adr/0033-android-audit.md)
- **Etykiety:** `android`, `security`, `infra`, `P1`

## Problem

`src-cordova/config.xml` ma na stałe:

- `scheme=http`, `hostname=localhost`,
- `android:usesCleartextTraffic="true"` przez `edit-config`,
- `allow-intent` dla `http://*/*` i `https://*/*`.

`scripts/build-mobile.mjs` nie ma wariantu release i akceptuje `VITE_PB_URL`
zarówno `http`, jak i `https`. Każdy APK z tą samą komendą jedzie na
niezabezpieczonym originie i pozwala WebView na cleartext do dowolnego hosta.
CSP (`script-src`, `connect-src`, `img-src` OSM) jest ustawiane tylko przez
Caddy; WebView ładuje pliki z asset loadera i **nie dostaje żadnego CSP**.

Dodatkowo zmiana `scheme=http` → `https` w przyszłości zmienia origin i kasuje
`localStorage`/IndexedDB: sesję, cache offline i kolejkę zapisów. To trzeba
zaplanować, a nie odkryć przy aktualizacji.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `src-cordova/config.xml:32-33` | `scheme=http`, `hostname=localhost` |
| `src-cordova/config.xml:78-84` | `usesCleartextTraffic=true` |
| `src-cordova/config.xml:19-23` | szeroki `allow-intent` |
| `infra/caddy/Caddyfile` | CSP/HSTS tylko na webie |
| `src-cordova/www/index.html` | brak `<meta http-equiv="Content-Security-Policy">` |
| `scripts/build-mobile.mjs:61-67` | brak walidacji HTTPS dla release |

**Pewność:** potwierdzone (konfiguracja i brak meta CSP).

## Zakres

- [ ] Rozdzielić config dev i release:
      - dev: `http://localhost`, cleartext, `VITE_PB_URL` może być HTTP;
      - release: `scheme=https`, cleartext wyłączony, `VITE_PB_URL` wymagane
        `https://`.
- [ ] `build-mobile.mjs` ma przyjmować jawny profil (`--dev`/`--release` lub
      `APP_ENV`) i walidować URL.
- [ ] Dodać CSP jako `<meta http-equiv="Content-Security-Policy">` do
      `index.html` (web i admin), z `connect-src` obejmującym publiczny API;
      nie używać `unsafe-eval`; `style-src` zgodnie z Quasar/Leaflet.
- [ ] Zawęzić `allow-intent` w release do `tel/mailto/geo` (+ ewentualnie
      `webcal` po A-02); `http(s)` linki obsługiwać przez InAppBrowser.
- [ ] Zaplanować migrację originu przy przejściu na HTTPS: eksport/import
      danych albo start release od razu na HTTPS, zanim pojawią się użytkownicy.
- [ ] Udokumentować w ADR/README, że `usesCleartextTraffic` i `scheme=http` są
      tylko dla dev.

## Poza zakresem

- Podpis release i `versionCode` — A-09.
- FCM/push.
- Zmiana hostingu Caddy.

## Kryteria akceptacji

- [ ] `npm run mobile:build -- --release` (lub równoważny profil) kończy się
      błędem, jeśli `VITE_PB_URL` nie jest `https://`.
- [ ] Manifest release nie zawiera `usesCleartextTraffic=true`.
- [ ] Strona w APK ma meta CSP; `connect-src` dopuszcza tylko API.
- [ ] `allow-intent` w release nie zawiera `http://*/*`.
- [ ] Dev build nadal działa z emulatorem (`10.0.2.2:8080`).
- [ ] Test `aapt dump xmltree`/`curl`/DevTools wklejony do issue.
- [ ] Bramka jakości zielona.

## Plan testów

1. Zbuduj release z `VITE_PB_URL=https://...` — sprawdź manifest i CSP.
2. Zbuduj release z `http://` — build ma failować.
3. Uruchom dev na emulatorze — ma działać.
4. Sprawdź, że link zewnętrzny w release otwiera się przez IAB, a nie
   dowolną aplikację z `allow-intent`.
5. Test migracji originu na kopii danych (jeśli dotyczy).

## Ryzyka / uwagi

- CSP może zablokować Leaflet/Quasar inline styles; testować na realnym
  ekranie, nie tylko w konsoli.
- Zmiana originu to jednorazowa utrata danych; nie robić jej po cichu.
- `scheme=https` z self-signed certyfikatem w dev wymaga zaufania certowi;
  dlatego dev zostaje na HTTP.
