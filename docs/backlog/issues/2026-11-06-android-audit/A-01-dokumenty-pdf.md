# A-01 — Dokumenty i PDF w APK

- **Typ:** bug
- **Priorytet:** P0
- **Warstwa:** android, web
- **Zależy od:** A-03 (mostek linków)
- **Blokuje:** bezpieczne korzystanie z dokumentów w terenie
- **Rozmiar:** L
- **Wymaga ADR:** nie (realizuje ADR-0033)
- **Etykiety:** `android`, `web`, `bug`, `P0`

## Problem

W Android WebView ścieżka „Dokumenty” jest w dużej części niesprawna:

1. Podgląd PDF osadza plik w `<iframe>` — Android WebView nie ma wbudowanego
   czytnika PDF, więc użytkownik widzi pusty prostokąt bez komunikatu.
2. „Drukuj”/„Podgląd” dla lokalnego pliku (`/documents/...`) przechodzi przez
   `target="_blank"` i mostek InAppBrowser do `_system`. `anchor.href` jest już
   zabsolutyzowany do `http://localhost/documents/...`, a systemowa przeglądarka
   nie ma serwera na `localhost` → błąd połączenia.
3. „Pobierz” używa `<a download>`; główny WebView Cordovy nie ma
   `DownloadListener` (jest tylko w InAppBrowser), więc kliknięcie jest ciche
   i nie tworzy pliku.
4. Przy braku dokumentu w buildzie (`www/documents`) lista z API nadal
   wygląda poprawnie, ale żaden plik się nie otwiera.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/views/DocumentsView.vue:205` | `<iframe :src="doc.fileUrl">` |
| `apps/web/src/views/DocumentPrintView.vue:53` | ten sam iframe w widoku wydruku |
| `apps/web/src/views/DocumentsView.vue:92-102` | `downloadDocument()` tworzy `<a download>` |
| `apps/web/src/views/DocumentsView.vue:171-183` | „Drukuj”/„Pobierz” z `target="_blank"` i `download` |
| `apps/web/src/pwa/cordovaLinks.ts:31-33` | `_system` z `anchor.href` (dla lokalnego pliku = `http://localhost/...`) |
| `packages/shared/src/validation.ts:333-341` | `fileUrl` może być ścieżką `/documents/...` |
| `src-cordova/platforms/android/CordovaLib/src/org/apache/cordova/engine/SystemWebViewClient.java` | asset loader serwuje `www/...` tylko wewnątrz WebView, nie na porcie TCP |

**Pewność:** potwierdzone (kod + ograniczenie WebView). Zachowanie `download`
w konkretnej wersji WebView wymaga testu na urządzeniu.

## Zakres

- [ ] Dodać jednoznaczny stan „PDF otwiera się poza aplikacją” zamiast pustego
      iframe w Cordovie; w webie pozostawić iframe.
- [ ] Dla lokalnych PDF-ów w APK użyć natywnego otwierania pliku
      (`FileProvider` + `ACTION_VIEW`, plugin Filesystem/FileOpener albo
      InAppBrowser z `content://`), a nie `http://localhost`.
- [ ] Dla PDF-ów z PocketBase (`/api/files/...`) budować publiczny URL
      (HTTPS) i otwierać przez systemową przeglądarkę/InAppBrowser `_system`.
- [ ] „Pobierz” w Cordovie: zapis do `Downloads` przez plugin albo akcja
      „Udostępnij plik”; nie używać samego `<a download>`.
- [ ] Pokazać błąd, gdy plik nie istnieje w pakiecie (404 asset loadera), zamiast
      pustego ekranu.
- [ ] Nie pokazywać „sukces pobrania”, dopóki zapis nie jest potwierdzony.

## Poza zakresem

- Podgląd PDF w wersji web (Chrome) — działa.
- Edycja treści dokumentów w panelu admina.
- Branding/ikony dokumentów.

## Kryteria akceptacji

- [ ] W APK „Dokumenty” → „Podgląd” pokazuje akcję „Otwórz PDF”, a po kliknięciu
      plik otwiera się w systemowym czytniku/Chrome; nie ma pustego iframe.
- [ ] Lokalny plik `NASZA_SLUZBA_12_2025.pdf` otwiera się bez adresu
      `http://localhost`.
- [ ] PDF z PocketBase otwiera się przez publiczny HTTPS (lub jest jasny
      komunikat, jeśli API jest tylko lokalne).
- [ ] „Pobierz” tworzy plik w `Downloads` albo otwiera systemowy share sheet;
      użytkownik widzi potwierdzenie dopiero po sukcesie.
- [ ] Brak pliku w `www/documents` daje czytelny komunikat, nie biały ekran.
- [ ] Test manualny na emulatorze i fizycznym Androidzie; wynik wklejony do issue.
- [ ] `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` — zielone.

## Plan testów

1. Emulator: Dokumenty → Podgląd każdego z 3 dokumentów.
2. Emulator: Drukuj/Pobierz dla dokumentu lokalnego i z API.
3. Sprawdzić `adb logcat` pod kątem `localhost`, `FileNotFoundException`,
   `ERR_CONNECTION_REFUSED`.
4. Fizyczny telefon: otwarcie w Chrome/Adobe Acrobat; powrót do aplikacji.
5. Test negatywny: usuń plik z `www/documents` i sprawdź komunikat.

## Ryzyka / uwagi

- Dodanie pluginu plikowego zwiększa APK i wymaga uprawnień; wybór pluginu
  powinien być świadomą decyzją (ADR-0033 pkt 1).
- `ACTION_VIEW` może nie mieć handlera PDF na czystym Androidzie — wtedy
  trzeba pokazać „Brak aplikacji do PDF” z linkiem do sklepu lub użyć
  InAppBrowser z Google Docs (wymaga publicznego URL).
- Nie kierować lokalnych plików do `_system` — to główna przyczyna błędu.
