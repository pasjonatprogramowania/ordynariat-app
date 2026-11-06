# A-02 — Pobieranie ICS/CSV, udostępnianie i `webcal`

- **Typ:** bug
- **Priorytet:** P0
- **Warstwa:** android, web
- **Zależy od:** A-03
- **Blokuje:** kalendarz, eksport danych i udostępnianie treści
- **Rozmiar:** M
- **Wymaga ADR:** nie (realizuje ADR-0033)
- **Etykiety:** `android`, `web`, `bug`, `P0`

## Problem

Cztery mechanizmy „webowe” nie mają odpowiednika w Android WebView:

1. **ICS** — `q-btn :href="..." :download="PLAN_ICS_FILENAME"`; WebView ignoruje
   `download`, a link do `.ics` może otworzyć surowy plik w WebView.
2. **CSV w panelu admina** — `Blob` + `URL.createObjectURL` + `<a download>` +
   natychmiastowy `revokeObjectURL`; w Cordovie pobieranie jest ignorowane,
   a UI potrafi pokazać sukces.
3. **`webcal://`** — „Subskrybuj w kalendarzu” to `<a href="webcal://...">`;
   `allow-intent` nie obejmuje `webcal`, więc Cordova blokuje nawigację.
4. **Udostępnianie** — `shareUrl = window.location.href` daje
   `http://localhost/index.html#/...`; `navigator.share` w WebView zwykle nie
   istnieje, a `navigator.clipboard` może odrzucić bez komunikatu.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/features/plan/components/CalendarFeedCard.vue:93-105` | `:download` dla ICS |
| `apps/web/src/features/plan/utils/calendarSubscription.ts:21` | budowa `webcal://` |
| `apps/web/src/features/plan/components/AddToCalendarButton.vue:27-34` | link kalendarza |
| `apps/admin/src/utils/csv.ts:29-37` | Blob + `<a download>` + `revokeObjectURL` |
| `apps/web/src/views/SongView.vue:170` | `shareUrl = window.location.href` |
| `apps/web/src/views/PrayerView.vue:91` | to samo dla modlitwy |
| `apps/web/src/components/ShareSheet.vue:19-37` | `navigator.share`, `navigator.clipboard`, pusty `catch` |
| `src-cordova/config.xml:19-23` | brak `webcal` w `allow-intent` |

**Pewność:** potwierdzone (kod/allow-list). Zachowanie `download`/`blob:`
w WebView wymaga testu na urządzeniu.

## Zakres

- [ ] ICS: w Cordovie otwierać przez systemowy share/`_system` z publicznym
      HTTPS albo zapisywać przez plugin; w webie pozostawić `download`.
- [ ] CSV: w Cordovie użyć share sheet/`Downloads` (plugin) albo endpointu API
      zwracającego plik; nie pokazywać sukcesu przed zapisem.
- [ ] `webcal:`: dodać `<allow-intent href="webcal:*" />` **albo** w Cordovie
      podstawić https/ICS i ukryć pozycję, jeśli system nie ma handlera.
- [ ] Udostępnianie: dodać `VITE_PUBLIC_APP_URL` (lub równoważny publiczny
      origin) i budować link z niego; w Cordovie bez publicznego URL pokazać
      „Link działa tylko w aplikacji” albo użyć natywnego share.
- [ ] `navigator.clipboard`: dodać fallback (`textarea` + `execCommand`/
      zaznaczenie) i komunikat przy błędzie; nie połykać `catch {}`.
- [ ] Sprawdzić, czy link Google Calendar (`https`) działa przez allow-intent.

## Poza zakresem

- Własny serwer kalendarza.
- Zmiana formatu ICS.
- Eksport danych osobowych z panelu (RODO) — tylko mechanizm pobrania.

## Kryteria akceptacji

- [ ] W APK „Pobierz plan (.ics)” tworzy plik lub otwiera share sheet; nie ma
      cichego braku akcji.
- [ ] W APK eksport CSV uczestników tworzy plik/share; UI nie kłamie o sukcesie.
- [ ] „Subskrybuj w kalendarzu” otwiera kalendarz albo jest jasno niedostępne
      z komunikatem; nie ma martwego kliknięcia.
- [ ] Udostępniony link do pieśni/modlitwy prowadzi do publicznego URL, nie do
      `http://localhost`.
- [ ] Kopiowanie pokazuje potwierdzenie albo instrukcję ręcznego skopiowania.
- [ ] Test manualny na emulatorze i telefonie; wynik w issue.
- [ ] Bramka jakości zielona.

## Plan testów

1. APK: Plan → „Dodaj do kalendarza” → każda z 3 opcji.
2. APK: eksport CSV z listy uczestników; sprawdzić `Download/` i share sheet.
3. APK: udostępnij pieśń; wklej link w notatniku — ma być publiczny.
4. Wyłącz internet i sprawdź komunikat zamiast cichego błędu.
5. Web: te same ścieżki mają działać jak dotychczas.

## Ryzyka / uwagi

- `webcal:` może nie mieć handlera na czystym Androidzie; dodanie do
  `allow-intent` nie gwarantuje otwarcia kalendarza.
- Publiczny URL musi być konfigurowalny przy buildzie; nie wpisywać go na
  sztywno w komponencie.
- Nie używać `navigator.share({ files })` bez sprawdzenia wsparcia w WebView.
