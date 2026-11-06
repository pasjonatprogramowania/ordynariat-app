# A-03 — Mostek InAppBrowser po `deviceready` i w panelu admina

- **Typ:** bug
- **Priorytet:** P0
- **Warstwa:** android, web
- **Zależy od:** -
- **Blokuje:** A-01, A-02, A-07
- **Rozmiar:** M
- **Wymaga ADR:** nie (realizuje ADR-0033)
- **Etykiety:** `android`, `web`, `bug`, `P0`

## Problem

`installCordovaLinkHandler()` jest wywoływane raz, na początku `bootstrap()`,
i sprawdza `window.cordova.InAppBrowser.open` synchronicznie. Namespace pluginu
jest jednak nakładany dopiero po asynchronicznym wczytaniu `cordova_plugins.js`.
Jeśli bootstrap wygra wyścig, funkcja wychodzi bez instalacji handlera i nie ma
ponowienia. Wtedy:

- `target="_blank"` w aplikacji pielgrzyma nie jest przechwytywany,
- lokalne linki (`/documents/...`) nie trafiają do `_system`,
- część schematów jest blokowana przez allow-list,
- panel admina nie ma mostka w ogóle, bo `www/admin/index.html` nie dostaje
  `cordova.js`.

`allow-intent` ratuje część linków `http(s)` (otwiera systemową przeglądarkę),
ale nie zastępuje mostka dla lokalnych zasobów i przyszłych funkcji natywnych.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/bootstrap.ts:60` | wywołanie przed `deviceready` |
| `apps/web/src/pwa/cordovaLinks.ts:19-23` | jednorazowy `return`, brak retry |
| `scripts/build-mobile.mjs:38-41` | `cordova.js` dopisywany tylko do `www/index.html` |
| `src-cordova/www/admin/index.html` | brak `cordova.js` |
| `cordova.js` / `cordova_plugins.js` | pluginy ładowane asynchronicznie, `deviceready` czeka na ich załadowanie |

**Pewność:** mechanizm potwierdzony w źródłach Cordovy; wystąpienie zależy od
czasu startu na urządzeniu (prawdopodobne).

## Zakres

- [ ] Instalować handler po `document.addEventListener('deviceready', ...)`
      (jednorazowo), z natychmiastową próbą jako fallback.
- [ ] Dodać ponowienie przy pierwszym kliknięciu, jeśli `InAppBrowser.open`
      pojawi się później; nie traktować braku pluginu jako stanu trwałego.
- [ ] Ujednolicić mostek dla aplikacji pielgrzyma i panelu admina:
      wspólny moduł albo transformacja `admin/index.html` dopisująca
      `cordova.js` i instalująca handler.
- [ ] Dla lokalnych ścieżek (`/documents/...`) **nie** wołać `_system` z
      `http://localhost`; przekazać do A-01 (natywne otwarcie).
- [ ] Nie łamać webu: na `http://localhost:8080` handler nie może przechwytywać
      linków wewnętrznych.

## Poza zakresem

- Zmiana allow-listy (`webcal`) — A-02.
- PDF i pobieranie plików — A-01.
- Natywne pluginy inne niż InAppBrowser.

## Kryteria akceptacji

- [ ] Po zimnym starcie APK `window.cordova.InAppBrowser.open` jest dostępne
      przed pierwszym kliknięciem linku; handler działa.
- [ ] Link `target="_blank"` do YouTube/OSM/Google Calendar otwiera systemową
      przeglądarkę.
- [ ] Lokalny link do PDF nie trafia do przeglądarki z `localhost` (jest
      obsłużony przez A-01).
- [ ] Panel admina pod `/admin/index.html` ma `cordova.js` i działa w nim
      otwieranie linków zewnętrznych.
- [ ] Test na wolnym starcie (emulator z ograniczoną pamięcią) — handler
      instaluje się mimo wyścigu.
- [ ] Test jednostkowy: brak `window.cordova` przy starcie, potem pojawienie
      się pluginu → handler się instaluje.
- [ ] Bramka jakości zielona.

## Plan testów

1. Wyczyść dane aplikacji, uruchom APK, natychmiast kliknij link zewnętrzny.
2. Sprawdź w `chrome://inspect`/konsoli, czy handler istnieje po `deviceready`.
3. Powtórz na urządzeniu wolniejszym lub z `--disable-web-security`? Nie —
   użyj normalnego emulatora z zimnym startem.
4. Panel admina: link do pliku/medium → systemowa przeglądarka.
5. `adb logcat | grep -i "Blocked"` — brak blokad dla obsługiwanych linków.

## Ryzyka / uwagi

- `deviceready` może nigdy nie przyjść, jeśli `cordova.js` nie zostanie
  załadowany; dodać timeout i komunikat diagnostyczny.
- Nie instalować handlera wielokrotnie — chronić flagą, ale umożliwić retry
  po nieudanej pierwszej próbie.
- Panel admina jest osobnym dokumentem; samo dodanie `cordova.js` nie wystarczy,
  jeśli nie wywoła `installCordovaLinkHandler`.
