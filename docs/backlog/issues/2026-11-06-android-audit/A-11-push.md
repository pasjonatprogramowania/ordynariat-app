# A-11 — Push w Cordovie: ukrycie martwej sekcji i timeout

- **Typ:** bug / UX
- **Priorytet:** P1
- **Warstwa:** android, web
- **Zależy od:** -
- **Blokuje:** unikanie mylącego UI
- **Rozmiar:** S
- **Wymaga ADR:** nie (ADR-0032 już mówi, że push wymaga FCM)
- **Etykiety:** `android`, `web`, `P1`

## Problem

Push webowy (VAPID + service worker) nie działa w Cordovie, bo service worker
nie jest tam rejestrowany. Mimo to:

- `isPushSupported()` sprawdza tylko `serviceWorker`/`PushManager`/`Notification`,
  które w WebView mogą istnieć,
- karta „Powiadomienia” w ustawieniach może zostać z samym tytułem,
- `subscribeToPush()` czeka na `navigator.serviceWorker.ready` bez timeoutu;
  jeśli SW nigdy nie wstanie, przełącznik zostaje w `busy=true`.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/pwa/push.ts:24-27` | `isPushSupported` bez guardu Cordovy |
| `apps/web/src/pwa/push.ts:82,118` | `await navigator.serviceWorker.ready` bez timeoutu |
| `apps/web/src/pwa/registerServiceWorker.ts:28-33` | SW nie jest rejestrowany w Cordovie |
| `apps/web/src/views/SettingsView.vue` | sekcja powiadomień |
| `apps/web/src/features/settings/components/PushToggle.vue` | `v-if="supported"`, stan `busy` |

**Pewność:** potwierdzone co do kodu; dostępność `PushManager` w WebView zależy
od wersji i wymaga testu na urządzeniu.

## Zakres

- [ ] `isPushSupported()` zwraca `false`, gdy `'cordova' in window` (albo gdy
      SW nie jest zarejestrowany).
- [ ] W Cordovie ukryć całą kartę „Powiadomienia” albo pokazać jasny komunikat
      „Powiadomienia push będą dostępne w kolejnej wersji”.
- [ ] Dodać timeout/race do `serviceWorker.ready`; przy braku SW nie zostawiać
      `busy=true`.
- [ ] Nie pokazywać komunikatu „zablokowane w ustawieniach przeglądarki” w APK.
- [ ] Udokumentować w ADR-0032/README, że push w APK wymaga FCM.
- [ ] Jeśli produkt chce push natywny, założyć osobne issue/ADR (FCM,
      `google-services.json`, uprawnienia).

## Poza zakresem

- Implementacja FCM.
- Push webowy w PWA (działa).
- Zmiana treści powiadomień.

## Kryteria akceptacji

- [ ] W APK ustawienia nie pokazują martwej sekcji push; jest komunikat lub
      sekcja ukryta.
- [ ] Przełącznik push nie zawiesza się w `busy`.
- [ ] W webie push działa jak dotychczas.
- [ ] Test jednostkowy: `isPushSupported` w Cordovie = false; timeout `ready`.
- [ ] Bramka jakości zielona.

## Plan testów

1. APK: Ustawienia → sprawdź sekcję powiadomień.
2. APK: spróbuj włączyć push (jeśli widoczne) — brak zawieszenia.
3. Web: push nadal działa.
4. Sprawdź konsolę pod kątem nieobsłużonych promise.

## Ryzyka / uwagi

- WebView może raportować `PushManager`, ale `Notification.requestPermission()`
  zwraca `denied`; nie polegać na samym `typeof`.
- Nie dodawać FCM „przy okazji” — to osobna decyzja i konfiguracja.
