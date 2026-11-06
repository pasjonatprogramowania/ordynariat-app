# S-03 — Stored XSS przez `file_url` i `map_points.icon`

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api, web, admin
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md), A-08
- **Etykiety:** `security`, `web`, `admin`, `P1`

## Problem

Dwa pola administracyjne trafiają do sinków HTML bez walidacji po stronie
serwera:

1. `pilgrimage_documents.file_url` — `TextField` bez walidacji schematu.
   Formularz sprawdza tylko `http(s)`/`/` w przeglądarce, ale API przyjmie
   `javascript:...`. Wartość trafia do `<a :href>` i `<iframe :src>`.
2. `map_points.icon` — wartość zaczynająca się od `mdi-` jest wstawiana do
   `L.divIcon({ html })` bez escapowania. Payload `mdi-"><img ...>` wykonuje
   się w panelu admina.

W webie CSP `script-src 'self'` blokuje część payloadów; w APK **nie ma CSP**
(A-08), więc luka jest krytyczna.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/migrations/1751002000_contacts_and_documents.js:70` | `file_url` TextField bez wzorca |
| `apps/web/src/views/DocumentsView.vue:171-183,205-210` | `href`/`src` bez walidacji |
| `apps/web/src/views/DocumentPrintView.vue:53` | iframe |
| `apps/api/migrations/1751001100_map_point_icon.js:9` | `icon` TextField |
| `apps/admin/src/views/MapPointsView.vue:61-70` | `mdi-` bez `escapeHtml` |
| `src-cordova/www/index.html` | brak meta CSP |

**Pewność:** potwierdzone w kodzie; egzekucja w APK wymaga testu.

## Zakres

- [ ] Walidacja serwerowa `file_url`: tylko `https?:` lub ścieżka względna
      bez `//`; odrzucać `javascript:`, `data:`, `file:`, `intent:`.
- [ ] Walidacja serwerowa `icon`: whitelist znanych ikon albo regex
      `^[a-z0-9-]{1,64}$`.
- [ ] Walidacja po stronie klienta przed każdym `href`/`src` (defense in depth).
- [ ] `map_points.icon`: escapować całą wartość albo użyć wyłącznie
      whitelisty (tak jak `MapView` w aplikacji pielgrzyma).
- [ ] Iframe PDF: `sandbox`/`referrerpolicy`, a w Cordovie nie osadzać (A-01).
- [ ] Dodać testy: payload `javascript:`, `data:`, `mdi-"><img...>` odrzucony
      przez API i nie renderowany.
- [ ] Zamknięcie wymaga A-08 (CSP/HTTPS) dla APK.

## Kryteria akceptacji

- [ ] API odrzuca `javascript:`/`data:` w `file_url` i nieznane `icon`.
- [ ] Panel admina nie wykonuje payloadu z `icon`.
- [ ] Aplikacja pielgrzyma nie wykonuje payloadu z `file_url`.
- [ ] Testy negatywne w CI.
- [ ] W APK meta CSP (A-08) jest obecne.

## Ryzyka

- Stare rekordy mogą już zawierać złośliwe wartości — walidować przy odczycie
  i/lub migracją oczyścić.
- CSP może blokować legalne zasoby (OSM, fonty); testować.
