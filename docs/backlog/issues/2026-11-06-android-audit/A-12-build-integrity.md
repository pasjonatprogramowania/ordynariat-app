# A-12 — Integralność builda mobilnego

- **Typ:** infra / build
- **Priorytet:** P1
- **Warstwa:** android, infra
- **Zależy od:** A-03
- **Blokuje:** A-13
- **Rozmiar:** M
- **Wymaga ADR:** nie (realizuje ADR-0033 pkt 6-7)
- **Etykiety:** `android`, `infra`, `P1`

## Problem

Build mobilny nie wymusza kompletności pakietu:

1. `toCordovaIndex()` (zamiana ścieżek + `cordova.js`) jest stosowany tylko do
   `www/index.html`; `www/admin/index.html` jest kopiowany bez `cordova.js`.
2. Brak `docs/to_display` nie zatrzymuje builda — `sync-documents.mjs` kończy
   się kodem 0, a APK może wyjść bez `www/documents`.
3. Do `www` trafia `sw.js` i `manifest.webmanifest`, mimo że SW nie jest w
   Cordovie rejestrowany (martwy balast).
4. `VITE_DEMO_ACCOUNTS` nie jest przekazywane przez build (A-06), więc build
   nie jest powtarzalny między maszynami.
5. Test mobilny sprawdza tylko `toCordovaIndex`, nie obecność admina,
   dokumentów ani `cordova.js` w adminie.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `scripts/build-mobile.mjs:36-43` | transformacja tylko `index.html` |
| `scripts/build-mobile.mjs:88-114` | kopiowanie web/admin bez walidacji |
| `scripts/sync-documents.mjs:9-12` | brak źródła → ostrzeżenie i exit 0 |
| `apps/web/vite.config.ts` | PWA plugin generuje `sw.js`/manifest |
| `tests/unit/mobile/build-mobile.test.mjs` | tylko `toCordovaIndex` |
| `src-cordova/www/admin/index.html` | brak `cordova.js` |

**Pewność:** potwierdzone (kod). W aktualnym buildzie `www/admin` i
`www/documents` istnieją, ale nie jest to wymuszone.

## Zakres

- [ ] Przepuszczać `admin/index.html` przez tę samą transformację co
      `index.html` (ścieżki + `cordova.js`) albo jawnie udokumentować, że
      admin jest web-only i nie potrzebuje Cordovy.
- [ ] W buildzie mobilnym sprawdzać:
      - `www/index.html` i `www/admin/index.html` istnieją,
      - `www/admin/index.html` zawiera `cordova.js`,
      - `www/documents` istnieje i ma co najmniej jeden plik (albo build
        kończy się błędem, jeśli dokumenty są wymagane),
      - nie ma `sw.js`/`manifest.webmanifest` (albo są jawnie dozwolone).
- [ ] Przekazywać `VITE_DEMO_ACCOUNTS` w wariancie dev (A-06).
- [ ] Dodać test builda, który uruchamia transformację i sprawdza powyższe.
- [ ] Nie kopiować source map do `www`, jeśli nie są potrzebne.

## Poza zakresem

- Zmiana PWA/web buildu.
- Nowe dokumenty treści.
- Release signing (A-09).

## Kryteria akceptacji

- [ ] Build mobilny kończy się błędem, jeśli brakuje `www/admin/index.html`,
      `www/admin/index.html` nie ma `cordova.js` albo brakuje `www/documents`.
- [ ] APK zawiera `assets/www/admin/index.html` i `assets/www/documents/...`.
- [ ] W `www` nie ma martwego `sw.js`/manifestu (lub jest jawny wyjątek).
- [ ] Test builda pokrywa te warunki; CI go uruchamia.
- [ ] `npm run mobile:build` jest powtarzalny z tym samym env.
- [ ] Bramka jakości zielona.

## Plan testów

1. Zbuduj APK; rozpakuj `tar -tf` i sprawdź ścieżki.
2. Usuń `docs/to_display` w kopii repo — build ma failować.
3. Usuń `cordova.js` z admina — build ma failować.
4. Uruchom test jednostkowy builda.
5. Porównaj dwa buildy z tym samym env.

## Ryzyka / uwagi

- Wymaganie `documents` może blokować buildy bez treści; jeśli tak, dodać
  jawny profil „bez dokumentów” zamiast cichego pomijania.
- `cordova.js` w adminie wymaga też wywołania mostka (A-03), samo wstrzyknięcie
  nie wystarczy.
- Usunięcie `sw.js` z `www` nie może psuć webowego PWA (to inny katalog).
