# A-14 — Porządki po audycie: plugin sieci, komentarze, admin hash edge-case

- **Typ:** chore
- **Priorytet:** P2
- **Warstwa:** android, web, dokumentacja
- **Zależy od:** -
- **Blokuje:** -
- **Rozmiar:** S
- **Wymaga ADR:** nie
- **Etykiety:** `android`, `web`, `P2`

## Problem

Po audycie zostały niespójności, które nie są krytyczne, ale wprowadzają w błąd
i utrudniają przyszłe poprawki:

1. `cordova-plugin-network-information` jest zainstalowany, ale kod nigdzie go
   nie używa; `useNetworkStatus` opiera się na `navigator.onLine` i zdarzeniach
   `window` (patrz A-04). Komentarz w `bootstrap.ts` obiecuje integrację,
   której nie ma.
2. Komentarze w `cordovaLinks.ts` i `router/index.ts` mówią o `file://`, a
   aplikacja działa na `http://localhost` (`config.xml`). To mylące przy
   zmianie `scheme`.
3. Panel admina z `createWebHashHistory('/admin/')` generuje href-y
   `/admin/#/...`; nawigacja w SPA działa, ale pełne wczytanie takiego adresu
   (long-press, wklejenie, reload) trafia na `/admin/` bez `index.html` i
   kończy się błędem w WebView. Na webie Caddy serwuje fallback.
4. Do `www` trafia `sw.js`/manifest PWA (A-12), a README/ADR nie mówią wprost,
   że to martwy balast.
5. `docs/adr/0032-cordova-android.md` opisuje stan sprzed audytu; trzeba
   dopisać link do ADR-0033/0034, nie zmieniając historii decyzji.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `src-cordova/package.json` / `config.xml` | plugin network-information |
| `apps/web/src/bootstrap.ts:79-86` | komentarz o integracji, `AppNetwork` wyłączony |
| `apps/web/src/app/composables/useNetworkStatus.ts` | brak `connection.type`/`deviceready` |
| `apps/web/src/pwa/cordovaLinks.ts:5` | komentarz o `file://` |
| `apps/web/src/router/index.ts:45` | komentarz o `file://` |
| `apps/admin/src/router/index.ts:19` | `createWebHashHistory(BASE_URL)` |
| `src-cordova/www/sw.js` | martwy plik w APK |

**Pewność:** potwierdzone (kod/pliki). Edge-case admina wymaga testu na
urządzeniu.

## Zakres

- [ ] Zdecydować: podłączyć plugin sieci w `useNetworkStatus` (po A-04) albo
      usunąć plugin i poprawić komentarz/README.
- [ ] Zaktualizować komentarze `file://` na `http://localhost` + wyjaśnić
      zależność od `scheme` w `config.xml`.
- [ ] Admin: w trybie hash nie przekazywać `BASE_URL` do
      `createWebHashHistory` (albo dodać mapowanie `/admin/` → `admin/index.html`
      w asset loaderze; drugie wymaga natywnego kodu).
- [ ] Dodać test/reload dla `/admin/#/...` na emulatorze; jeśli problem
      potwierdzony, naprawić; jeśli nie, opisać ograniczenie.
- [ ] Usunąć `sw.js`/manifest z `www` (A-12) i zaktualizować README.
- [ ] Dopisać link do ADR-0033/0034 w ADR-0032 (bez zmiany decyzji) lub w
      „Powiązanych”.

## Poza zakresem

- Zmiana routera admina na history.
- Usuwanie pluginów innych niż network-information.
- Refaktor UI.

## Kryteria akceptacji

- [ ] Brak nieużywanego pluginu albo jest używany i udokumentowany.
- [ ] Komentarze nie kłamią o `file://`.
- [ ] `/admin/#/...` w APK: zachowanie opisane; jeśli da się naprawić bez
      natywnego kodu — naprawione; jeśli nie — jawny limit w ADR/README.
- [ ] `www` nie zawiera martwego SW/manifestu.
- [ ] ADR-0032 linkuje do audytu.
- [ ] Bramka jakości zielona.

## Plan testów

1. APK: otwórz `/admin/index.html`, skopiuj href RouterLink, wklej w WebView
   (lub long-press → otwórz) — sprawdź, czy ładuje panel.
2. Sprawdź `useNetworkStatus` po wyłączeniu Wi-Fi.
3. `rg "file://" apps/web/src` — brak nieaktualnych komentarzy.
4. `tar -tf` APK — brak `sw.js`.

## Ryzyka / uwagi

- Usunięcie `createWebHashHistory(BASE_URL)` może zmienić href-y i testy;
  sprawdzić deep-linki admina.
- Nie usuwać pluginu network-information, jeśli A-04 go podłączy.
- Zmiana komentarzy nie może zmieniać zachowania.
