# A-04 — Kolejka offline i zdarzenia sieci

- **Typ:** bug
- **Priorytet:** P0
- **Warstwa:** android, web, api-client
- **Zależy od:** -
- **Blokuje:** A-15 (współbieżna edycja)
- **Rozmiar:** L
- **Wymaga ADR:** nie (realizuje ADR-0033 pkt 3)
- **Etykiety:** `android`, `web`, `bug`, `P0`

## Problem

Aplikacja ma działać w terenie bez zasięgu, ale mechanizm reakcji na sieć jest
niespójny z Cordovą:

1. Kod słucha `window.addEventListener('online'/'offline')`, a
   `cordova-plugin-network-information` wysyła zdarzenia przez
   `cordova.fireDocumentEvent`, czyli na `document` i **bez bąbelkowania**.
   Listener na `window` nigdy się nie wywołuje.
2. Po powrocie z tła nie ma obsługi `pause`/`resume`; `visibilitychange`
   w WebView nie jest pewne.
3. `writeQueue` zwiększa `attempts` dla każdego błędu `retryable`, w tym
   `network`/`timeout`. Pięć nieudanych flushów w offline trwale oznacza wpis
   jako `failed`.
4. `watch(session.isAuthenticated)` przy `false` woła `writeQueue.clear()`.
   Wylogowanie lub dowolny 401 (także w panelu admina) kasuje oczekujące zapisy.
5. Flush w `OfflineQueueBanner` może wystartować przed `session.restore()`, więc
   request leci bez `Authorization`.
6. `defaultStorage()` wybiera IndexedDB po samym `typeof`, bez otwarcia bazy.
   Awaria `indexedDB.open` trwale wyłącza kolejkę; baner pokazuje „0”.
7. Brak `navigator.storage.persist()` i ciche `QuotaExceededError` przy
   `localStorage`/cache.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/app/composables/useNetworkStatus.ts:40-41` | listenery na `window` |
| `apps/web/src/app/components/OfflineQueueBanner.vue:54` | listener na `window` |
| `apps/web/src/app/appData.ts:91` | `window.addEventListener('online', onReconnect)` |
| `src-cordova/platforms/android/platform_www/cordova.js` | `initEvent(type, false, false)` + `document.dispatchEvent` |
| `apps/web/src/app/appData.ts:64-73` | `writeQueue.clear()` przy `isAuthenticated === false` |
| `packages/api-client/src/queue/writeQueue.ts:205-215` | `attempts++` dla `retryable`, `failed` po limicie |
| `packages/api-client/src/queue/writeQueue.ts:52-63,96-103` | wybór IndexedDB bez fallbacku |
| `apps/web/src/app/queue.ts` / `apps/web/src/app/components/OfflineQueueBanner.vue` | flush po mount/visibility, bez bramki sesji |

**Pewność:** potwierdzone (kod + źródła pluginów). Zachowanie `visibilitychange`
w konkretnym WebView wymaga testu na urządzeniu.

## Zakres

- [ ] Nasłuchiwać `online`/`offline` na `document` (zgodnie z pluginem) i
      ewentualnie mostkować do `window` dla web.
- [ ] Po `deviceready` dodać `document.addEventListener('pause'/'resume')`:
      na `resume` odczytać sieć, `writeQueue.flush()`, odświeżyć dane.
- [ ] Nie zwiększać `attempts` dla błędów `network`/`timeout`; po powrocie
      sieci resetować backoff i ponowić.
- [ ] Nie czyścić kolejki przy 401/wylogowaniu; zachować wpisy i pokazać je
      jako „osierocone” lub wymagające ponownego logowania.
- [ ] Zapewnić `session.restore()` przed pierwszym flush; ewentualnie blokada
      flushu do zdarzenia „session restored”.
- [ ] IndexedDB: otworzyć bazę przy inicjalizacji; przy błędzie przełączyć się
      na `createMemoryStorage()` z logiem; dodać `onblocked`/timeout.
- [ ] Dodać `navigator.storage.persist()` po `deviceready`/starcie; obsłużyć
      `QuotaExceededError` i pokazać realny stan „nie zapisano”.
- [ ] Baner kolejki rozróżnia „0 oczekujących” od „magazyn niedostępny”.

## Poza zakresem

- Rozwiązywanie konfliktów między urządzeniami — A-15.
- Natywny background sync/FCM.
- Zmiana modelu kolejki na serwerową.

## Kryteria akceptacji

- [ ] W APK: wyłącz sieć, zrób zapis, włącz sieć → kolejka sama się opróżnia
      bez restartu aplikacji.
- [ ] Pięć kolejnych prób offline nie oznacza wpisu jako `failed`.
- [ ] 401/wylogowanie nie usuwa oczekujących zapisów; użytkownik widzi, co
      zrobić.
- [ ] Po zimnym starcie z oczekującym zapisem request ma `Authorization`.
- [ ] Awaria IndexedDB nie blokuje zapisu (fallback) i jest widoczna w UI.
- [ ] Testy jednostkowe: `online` na `document`, brak `attempts++` dla network,
      brak `clear()` przy 401, kolejność restore→flush.
- [ ] Bramka jakości zielona.

## Plan testów

1. Emulator: samolot → zapis → samolot off → obserwuj flush.
2. Emulator: pięć razy wejdź/wyjdź z tła bez sieci; sprawdź `attempts`.
3. Emulator: zabij proces z oczekującym zapisem; uruchom ponownie.
4. Wstrzyknij błąd `indexedDB.open` w WebView i sprawdź fallback.
5. Zapełnij `localStorage` i sprawdź komunikat o braku miejsca.

## Ryzyka / uwagi

- `pause`/`resume` są specyficzne dla Cordovy; web musi dalej działać na
  `visibilitychange`.
- Nie wolno bez końca ponawiać zapisu bez backoffu — po powrocie sieci
  resetować limit, ale zachować maksymalny czas życia wpisu.
- Kolejka może zawierać dane osobowe; nie logować treści wpisów.
