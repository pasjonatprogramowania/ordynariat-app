# E5 — Kalendarz i powiadomienia

- **Cel epiku:** umożliwić pielgrzymowi subskrypcję planu pielgrzymki w kalendarzu telefonu (feed iCal), dodanie pojedynczego wydarzenia jednym kliknięciem oraz powiadomienia push o zmianie planu.
- **Wartość dla użytkownika:** plan trafia tam, gdzie pielgrzym i tak patrzy — do kalendarza — a zmiana godziny lub miejsca nie jest przegapiona, bo telefon sam przypomina.
- **Zależne epiki:** wymaga E1 (pole `pilgrimages.ical_token` w B-03 oraz kolekcja `push_subscriptions` w B-05), E2 (widok wydarzenia F-13, service worker P-01). Implementacja C-03 wymaga **nowego ADR-0012** zatwierdzonego PRZED kodem.
- **Definicja ukończenia epiku (DoD):**
  - [ ] Feed iCal dla pielgrzymki importuje się w Google Calendar i w Apple Calendar: liczba wydarzeń i godziny zgadzają się z planem w aplikacji.
  - [ ] Zmiana wydarzenia w panelu powoduje aktualizację wpisu w kalendarzu (rosnący `SEQUENCE` i nowy `LAST-MODIFIED`).
  - [ ] Pojedyncze wydarzenie pobiera się jako plik `.ics` i otwiera w kalendarzu telefonu; link do Google Calendar zawiera wyłącznie dane wydarzenia.
  - [ ] Powiadomienie push dociera po zmianie planu, a jego treść nie zawiera danych osobowych; ADR-0012 jest zatwierdzony przed pierwszym commitem C-03.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| C-01 | Subskrypcja kalendarza: publiczny feed iCal z tokenem w adresie | B-03, F-13 | L | `packages/shared/src/ical/**`, `apps/api/hooks/ical.pb.js` |
| C-02 | Dodanie pojedynczego wydarzenia do kalendarza | C-01, F-13 | M | `apps/web/src/features/plan/components/AddToCalendarButton.vue` |
| C-03 | Powiadomienia push o zmianie planu (wymaga ADR-0012) | B-05, P-01 | L | `apps/web/src/pwa/push.ts`, `apps/api/hooks/push.pb.js` |

---

## C-01 — Subskrypcja kalendarza: publiczny feed iCal z tokenem w adresie

**Cel:** powstaje publiczny, read-only endpoint zwracający wydarzenia pielgrzymki w formacie iCal (RFC 5545). Adres zawiera nieodgadywalny token, więc kalendarz w telefonie może go odświeżać bez logowania OTP.

**Kontekst:** aplikacje kalendarzowe (Google Calendar, Apple Calendar, Thunderbird) nie obsługują logowania kodem OTP — nie mają pola na kod i nie potrafią odświeżyć tokenu sesji. Jedynym sposobem na subskrypcję planu jest adres z sekretem w środku. Prototyp nie ma żadnej formy eksportu planu poza `window.print()` (`legacy/pielgrzym-vue/src/views/PlanView.vue:16,26`, audyt poz. 11), a model danych nie ma pola tokenu. Bezpieczeństwo opiera się więc na trzech filarach: losowy token o wysokiej entropii, wyłącznie opublikowane wydarzenia oraz brak jakichkolwiek danych osobowych w feedzie.

**Zależy od:** B-03, F-13

> Uwaga: zależność od B-03 wynika z pola `pilgrimages.ical_token`, a od F-13 z widoku wydarzenia, który jest źródłem danych dla feedu.

**Rozmiar:** L

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/shared/src/ical/buildCalendar.ts` | `buildCalendar(events, options): string` — generator ICS |
| utwórz | `packages/shared/src/ical/escape.ts` | `escapeText`, `foldLine` (zawijanie 75 oktetów), `formatUtc` |
| utwórz | `packages/shared/src/ical/types.ts` | `CalendarEventInput`, `CalendarOptions` |
| utwórz | `apps/api/hooks/ical.pb.js` | endpoint `GET /api/ordynariat/ical/<token>.ics` (wymaga E1) |
| zmień | `apps/admin/src/features/pilgrimages/components/PilgrimageFormDialog.vue` | przycisk „Wygeneruj nowy adres kalendarza” z potwierdzeniem |
| utwórz | `tests/unit/ical/buildCalendar.spec.ts` | testy generatora |
| utwórz | `tests/integration/ical/feed.integration.spec.ts` | testy endpointu przeciwko PocketBase |

**Jak to zrobić (kroki):**
1. `buildCalendar`: nagłówek `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID:-//Ordynariat Polowy//Przewodnik Pielgrzyma//PL`, `CALSCALE:GREGORIAN`, `METHOD:PUBLISH`, `X-WR-CALNAME:Pielgrzymka <nazwa>`, `X-WR-TIMEZONE:UTC`; każde wydarzenie jako `VEVENT`.
2. `VEVENT`: `UID:<eventId>@ordynariat` (stabilny — identyfikator rekordu, nie losowy), `DTSTAMP` (moment generacji, UTC), `DTSTART`/`DTEND` w UTC z sufiksem `Z`, `SUMMARY` (tytuł), `LOCATION` (miejsce + adres), `DESCRIPTION` (opis + wskazania + typ wydarzenia), `GEO` (jeśli są współrzędne), `LAST-MODIFIED` (`updatedAt` rekordu), `SEQUENCE` (liczba z pola `revision` rekordu — musi rosnąć przy każdej zmianie, inaczej kalendarz nie odświeży wpisu).
3. Escaping i zawijanie: przecinki, średniki, backslashe i znaki nowej linii escapowane zgodnie z RFC 5545; każda linia zawijana do 75 oktetów z kontynuacją zaczynającą się od spacji. To najczęstsze źródło „kalendarz pokazuje krzaki” — test na polskie znaki diakrytyczne jest obowiązkowy.
4. Endpoint: `GET /api/ordynariat/ical/<token>.ics` — szuka pielgrzymki po `ical_token`, zwraca 404 dla nieznanego tokenu (nie 403 — nie potwierdzamy istnienia), `Content-Type: text/calendar; charset=utf-8`, `Cache-Control: public, max-age=300` (kalendarze odpytują rzadko, ale nie chcemy cache'ować na godziny), `X-Robots-Tag: noindex` i `Content-Disposition: inline; filename="pielgrzymka-<slug>.ics"`.
5. Feed zawiera WYŁĄCZNIE wydarzenia z opublikowanego planu (`planPublishedAt` nie jest `null`) i tylko dla pielgrzymki oznaczonej jako niearchiwalna. Żadnych danych uczestników, kontaktów do osób, numerów telefonów opiekunów ani informacji o grupach — feed jest publiczny dla każdego, kto zna adres.
6. Token: 32 losowe bajty (`crypto.randomBytes(32)`) kodowane `base64url`, generowane w B-03; ponowne wygenerowanie unieważnia stary adres (przycisk w panelu z potwierdzeniem). Token nie jest logowany — w logach pojawia się wyłącznie jego skrót (pierwsze 6 znaków + `***`).
7. Rate limiting: maksymalnie 60 żądań na minutę na token (ochrona przed scrapingiem); przekroczenie zwraca `429`.
8. Adres do subskrypcji pokazuj w aplikacji na ekranie `/plan` (sekcja „Subskrybuj w kalendarzu”) z przyciskiem „Kopiuj adres” — użytkownik 60+ nie przepisze 43 znaków ręcznie.

**Kontrakt / interfejsy:**
- `buildCalendar(events: ReadonlyArray<CalendarEventInput>, options: CalendarOptions): string`; `interface CalendarOptions { calendarName: string; timezone?: 'UTC'; prodId?: string }`.
- `interface CalendarEventInput { id: string; title: string; description: string; location: string; startAt: string; endAt: string | null; lat: number | null; lng: number | null; updatedAt: string; revision: number }`.
- Endpoint: `GET /api/ordynariat/ical/<token>.ics` → 200 z ICS, 404 dla złego tokenu, 429 przy przekroczeniu limitu.
- Pole `pilgrimages.ical_token` (B-03) — jedyne miejsce przechowywania tokenu; brak kolumny pomocniczej.

**Testy (obowiązkowe):**
- `tests/unit/ical/buildCalendar.spec.ts`: (a) dwa wydarzenia dają dwa bloki `VEVENT` z `DTSTART:20270815T060000Z`; (b) tytuł z przecinkiem, średnikiem i polskimi znakami jest poprawnie escapowany i zawinięty do 75 oktetów; (c) wydarzenie bez `endAt` ma `DTEND` równy `DTSTART` + 60 minut, a nie brak pola; (d) `SEQUENCE` rośnie razem z `revision`.
- `tests/integration/ical/feed.integration.spec.ts`: (a) poprawny token zwraca 200 z `Content-Type: text/calendar` i liczbą `VEVENT` równą liczbie opublikowanych wydarzeń; (b) plan niepublicowany zwraca kalendarz bez wydarzeń (nie 404); (c) feed nie zawiera adresu e-mail, numeru telefonu ani nazwiska żadnego uczestnika (skan treści pod wzorce).
- Test negatywny: nieznany token → 404 (bez ujawniania, czy pielgrzymka istnieje); po ponownym wygenerowaniu tokenu stary adres zwraca 404; 61. żądanie w minucie → 429.
- Komenda: `npm run test --project shared -- ical` oraz `npm run test:integration -- ical`.

**Kryteria akceptacji:**
- [ ] Feed importuje się w Google Calendar i Apple Calendar, a godziny są zgodne z planem (wydarzenia w UTC, prezentowane lokalnie).
- [ ] Zmiana wydarzenia w panelu podnosi `SEQUENCE` i `LAST-MODIFIED`, przez co kalendarz aktualizuje wpis.
- [ ] Feed nie zawiera żadnych danych osobowych (test skanujący).
- [ ] Stary token po regeneracji zwraca 404, a adres nie jest indeksowany (`noindex`).
- [ ] Rate limiting działa (429 przy przekroczeniu limitu).

**Dowód wykonania (wymagany w PR):**
- `npm run test --project shared -- ical` i `npm run test:integration -- ical` → wklejone wyniki.
- Zrzut ekranu Google Calendar z zaimportowanymi wydarzeniami (dane demonstracyjne).
- Wklejony fragment pliku ICS (nagłówek + jedno `VEVENT`) z widocznym escapowaniem polskich znaków.

**ADR:** ADR-0005 pkt 2 (dane publiczne poza cache'owaniem danych osobowych), ADR-0010 pkt 2 (minimalizacja — feed bez danych osobowych), ADR-0007 pkt 7 (adresy bez końcowego slasha w UI, ale endpoint API poza routerem SPA). Publiczny endpoint z tokenem w adresie to zmiana kontraktu API — **wymaga nowego ADR-00XX: publiczny feed iCal i model tokenu dostępu do planu** (wraz z analizą ryzyka: token w adresie trafia do historii przeglądarki i logów serwera).
**Ryzyka / uwagi:** Token w adresie jest sekretem — nie loguj go, nie wysyłaj do analityki, nie umieszczaj w przykładach dokumentacji. Feed nie może zawierać danych o grupach ani kontaktów do koordynatorów, nawet jeśli wydają się nieszkodliwe. Kalendarze odpytują feed rzadko (Google nawet co kilka godzin) — nie obiecuj w UI natychmiastowej aktualizacji, napisz „kalendarz odświeży plan w ciągu kilku godzin”.

---

## C-02 — Dodanie pojedynczego wydarzenia do kalendarza

**Cel:** na ekranie wydarzenia pojawia się przycisk „Dodaj do kalendarza”, który pobiera plik `.ics` z pojedynczym wydarzeniem albo otwiera Google Calendar z wypełnionymi danymi.

**Kontekst:** subskrypcja całego planu (C-01) nie odpowiada potrzebie „chcę zapisać tylko mszę inauguracyjną” — użytkownik, który nie chce subskrybować całego kalendarza, potrzebuje pojedynczego wpisu. Mockup ekranu wydarzenia pokazuje akcje kontekstowe (`szczeg_y_wydarzenia_msza_wi_ta:204-218`), a ADR-0010 pkt 2 zabrania wysyłania danych osobowych do usług zewnętrznych — link do Google Calendar może zawierać wyłącznie dane samego wydarzenia.

**Zależy od:** C-01, F-13

**Rozmiar:** M

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/plan/components/AddToCalendarButton.vue` | przycisk z menu: plik `.ics` / Google Calendar |
| utwórz | `apps/web/src/features/plan/composables/useAddToCalendar.ts` | generowanie pliku i linku |
| zmień | `apps/web/src/features/plan/views/EventView.vue` | umieszczenie przycisku w sekcji akcji |
| zmień | `apps/web/src/locales/pl.json` | klucze `calendar.addToCalendar`, `calendar.downloadIcs`, `calendar.google` |

**Jak to zrobić (kroki):**
1. `useAddToCalendar(event)` buduje treść ICS przez `buildCalendar([event], { calendarName: event.title })` z C-01 — ten sam generator dla subskrypcji i pojedynczego wydarzenia, żadnej drugiej implementacji.
2. Pobieranie pliku: `Blob` z typem `text/calendar;charset=utf-8` i `URL.createObjectURL`; nazwa pliku `wydarzenie-<slug>-<RRRR-MM-DD>.ics`; po pobraniu zwolnij obiekt URL.
3. Link do Google Calendar: `https://calendar.google.com/calendar/render?action=TEMPLATE` z parametrami `text`, `dates` (`RRRRMMDDTHHMMSSZ/RRRRMMDDTHHMMSSZ`), `location`, `details`. Wszystkie wartości kodowane przez `encodeURIComponent`; w `details` wyłącznie opis wydarzenia i wskazania, bez danych kontaktowych osób.
4. Link otwierany w nowej karcie z `rel="noopener noreferrer"` i wyłącznie w wyniku akcji użytkownika (żadnych automatycznych przekierowań, żadnego prefetchu).
5. Wydarzenie bez `endAt`: przyjmij czas trwania 60 minut i zaznacz to w UI („czas trwania przyjęty: 1 godzina”) — lepiej pokazać założenie niż wysłać wpis bez końca.
6. Nie dodawaj integracji z API Google (OAuth) — wymagałoby to konta, zgód i nowego ADR-a; link `render?action=TEMPLATE` nie wymaga logowania do naszego systemu i działa również dla niezalogowanych.
7. Na urządzeniach z zainstalowaną PWA plik `.ics` otwiera systemowy kalendarz; dla przeglądarki desktopowej pokaż komunikat „Plik zapisany — otwórz go, aby dodać do kalendarza”.

**Kontrakt / interfejsy:**
- `useAddToCalendar(event: Event): { downloadIcs(): void; googleCalendarUrl: ComputedRef<string>; assumedDuration: ComputedRef<boolean> }`.
- Nazwa pliku: `wydarzenie-<slug>-<RRRR-MM-DD>.ics`; typ MIME `text/calendar`.
- Generowanie ICS wyłącznie przez `buildCalendar` z C-01 (wspólny kontrakt; zmiana formatu w jednym miejscu).
- `data-testid`: `event-add-to-calendar`, `event-download-ics`, `event-google-calendar`.

**Testy (obowiązkowe):**
- `apps/web/src/features/plan/__tests__/addToCalendar.spec.ts`: (a) kliknięcie „Pobierz plik” tworzy `Blob` zawierający dokładnie jeden `VEVENT` z poprawnym `DTSTART`; (b) link Google zawiera `text` i `dates` zgodne z wydarzeniem; (c) wydarzenie bez `endAt` ustawia `assumedDuration = true` i `DTEND` = `DTSTART` + 60 min.
- Test negatywny: link do Google Calendar nie zawiera adresu e-mail, numeru telefonu ani nazwiska (asercja na brak tych wzorców w URL); przy braku współrzędnych parametr `location` zawiera wyłącznie nazwę miejsca, bez współrzędnych.
- Komenda: `npm run test -w @ordynariat/web -- addToCalendar`.

**Kryteria akceptacji:**
- [ ] Plik `.ics` otwiera się w kalendarzu telefonu i zawiera poprawne godziny (UTC → czas lokalny).
- [ ] Link do Google Calendar zawiera wyłącznie dane wydarzenia.
- [ ] Przyjęty czas trwania jest widoczny w UI, gdy wydarzenie nie ma godziny końca.
- [ ] Nie ma integracji OAuth z Google i żadnych żądań wysyłanych bez akcji użytkownika.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- addToCalendar` → wklejony wynik.
- Zrzut ekranu wydarzenia w kalendarzu telefonu po imporcie pliku.
- Wklejony wygenerowany link do Google Calendar (dane demonstracyjne, bez danych osobowych).

**ADR:** ADR-0010 pkt 2 i 10 (minimalizacja danych, brak transferu danych osobowych do usług zewnętrznych), ADR-0004 (komponenty Vuetify), C-01 (wspólny generator ICS).
**Ryzyka / uwagi:** Link do Google Calendar jest żądaniem do usługi zewnętrznej (poza EOG) — wysyłamy wyłącznie dane wydarzenia i tylko po kliknięciu użytkownika. Nie dodawaj automatycznego otwierania linku ani „zapisz i udostępnij w kalendarzu” bez akcji użytkownika.

---

## C-03 — Powiadomienia push o zmianie planu (wymaga ADR-0012)

**Cel:** pielgrzym, który wyraził zgodę, dostaje powiadomienie w telefonie, gdy plan się zmieni (nowe wydarzenie, zmiana godziny, zmiana miejsca, odwołanie); subskrypcje są przechowywane w bazie i czyszczone, gdy wygasną.

**Kontekst:** plan pielgrzymki zmienia się w trakcie (pogoda, decyzje organizatora), a użytkownik w terenie nie ma jak zauważyć aktualizacji — aplikacja PWA nie działa w tle bez powiadomień. ADR-0005 pkt 4 opisuje service worker jako warstwę offline, ale nie rozstrzyga powiadomień push; wysyłka przez zewnętrzny serwis push (Google FCM, Mozilla, Apple) oznacza przetwarzanie danych poza naszą infrastrukturą, więc **implementacja wymaga nowego ADR-0012 zatwierdzonego przed pierwszym commitem** (zakres danych w payloadzie, lokalizacja przetwarzania, podstawa prawna, sposób wycofania zgody). Na iOS powiadomienia push w PWA działają tylko dla aplikacji dodanej do ekranu głównego (iOS 16.4+) i wymagają zgody użytkownika — to ograniczenie produktowe, nie błąd.

**Zależy od:** B-05, P-01

> Uwaga: zależność od B-05 wynika z kolekcji `push_subscriptions`, a od P-01 z service workera dostarczanego przez `vite-plugin-pwa`.

**Rozmiar:** L

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/pwa/push.ts` | `registerPush()`, `unregisterPush()`, `isPushSupported()` |
| utwórz | `apps/web/src/pwa/sw-push.ts` | obsługa zdarzeń `push` i `notificationclick` w service workerze |
| utwórz | `apps/web/src/features/settings/components/PushToggle.vue` | przełącznik zgody z wyjaśnieniem i instrukcją dla iOS |
| utwórz | `apps/api/hooks/push.pb.js` | wysyłka powiadomień po zmianie wydarzenia (wymaga E1) |
| zmień | `apps/web/src/features/settings/views/SettingsView.vue` | sekcja „Powiadomienia” |
| utwórz | `docs/adr/0012-powiadomienia-push.md` | ADR zatwierdzony PRZED implementacją |
| utwórz | `tests/unit/pwa/push.spec.ts` | testy rejestracji i wyrejestrowania |

**Jak to zrobić (kroki):**
1. **Najpierw ADR-0012** (docs/adr/0012-powiadomienia-push.md) z rozważonymi alternatywami (brak powiadomień, e-mail, SMS, push przez własny serwer) i jawną analizą: jakie dane trafiają do serwisu push (endpoint urządzenia, klucze, treść powiadomienia), gdzie są przetwarzane, jak realizujemy wycofanie zgody i usunięcie subskrypcji. Bez zatwierdzonego ADR-a nie pisz kodu.
2. Zgoda: przełącznik w `/ustawienia` domyślnie WYŁĄCZONY; włączenie wywołuje `Notification.requestPermission()` wyłącznie w odpowiedzi na kliknięcie użytkownika (przeglądarki blokują prośby bez interakcji). Odmowa → komunikat z instrukcją włączenia w ustawieniach przeglądarki, bez ponawiania pytania.
3. Rejestracja: `registerPush()` pobiera klucz publiczny VAPID z konfiguracji (`VITE_VAPID_PUBLIC_KEY`), tworzy subskrypcję przez `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` i zapisuje ją przez API w kolekcji `push_subscriptions`.
4. Rekord subskrypcji: `{ participant (rel), pilgrimage (rel), endpoint, keys_p256dh, keys_auth, locale, created_at, last_success_at, failure_count, user_agent_summary }`. `endpoint` jest kluczem logicznym — ponowna rejestracja na tym samym urządzeniu aktualizuje rekord, nie tworzy duplikatu.
5. Service worker: `push` → `self.registration.showNotification(title, { body, tag, data: { url } })`; `notificationclick` → `clients.openWindow(data.url)` z fokusem na istniejącej karcie, jeśli jest otwarta. Tag powiadomienia: `plan-<pilgrimageId>` — nowe powiadomienie zastępuje poprzednie, żeby nie zasypać użytkownika.
6. Wysyłka: hook po stronie API (`apps/api/hooks/push.pb.js`) po zapisie wydarzenia w opublikowanym planie buduje minimalny payload `{ title, body, url, tag }` i wysyła go do wszystkich subskrypcji pielgrzymki. Treść NIE zawiera danych osobowych, nazwisk uczestników ani numerów telefonów — wyłącznie tytuł wydarzenia, zmianę („zmiana godziny”) i godzinę.
7. Czyszczenie: odpowiedź `404`/`410` od serwisu push oznacza wygasłą subskrypcję — usuń rekord i zwiększ licznik; po 3 nieudanych wysyłkach z rzędu rekord jest usuwany. Wyrejestrowanie w aplikacji usuwa rekord natychmiast.
8. Wyczerpanie limitu: maksymalnie jedno powiadomienie na pielgrzymkę na 15 minut (grupowanie zmian w jednym komunikacie) — inaczej seria edycji planu zamieni się w spam.
9. iOS: przed włączeniem sprawdź `isPushSupported()` i tryb `standalone`; jeśli aplikacja nie jest zainstalowana na ekranie głównym, pokaż instrukcję „Dodaj do ekranu głównego, aby włączyć powiadomienia”, zamiast pokazywać przełącznik, który nie zadziała.
10. Klucz prywatny VAPID wyłącznie w zmiennych środowiskowych serwera (nigdy w repo ani w obrazie — AGENTS.md §5); brak klucza = funkcja wyłączona, a nie błąd startu.

**Kontrakt / interfejsy:**
- `registerPush(): Promise<Result<void>>`, `unregisterPush(): Promise<Result<void>>`, `isPushSupported(): boolean`, `isStandalone(): boolean`.
- Kolekcja `push_subscriptions` (B-05): `{ participant, pilgrimage, endpoint, keys_p256dh, keys_auth, locale, created_at, last_success_at, failure_count }`.
- Payload powiadomienia: `{ title: string; body: string; url: string; tag: string }` — bez danych osobowych.
- Zmienne środowiskowe: `VAPID_PUBLIC_KEY` (serwer), `VITE_VAPID_PUBLIC_KEY` (klient), `VAPID_PRIVATE_KEY` (tylko serwer).
- `data-testid`: `settings-push-toggle`, `settings-push-denied`, `settings-push-ios-hint`.

**Testy (obowiązkowe):**
- `tests/unit/pwa/push.spec.ts`: (a) `registerPush()` przy udzielonej zgodzie tworzy dokładnie jeden wpis (drugie wywołanie aktualizuje istniejący); (b) `unregisterPush()` usuwa wpis i wywołuje `subscription.unsubscribe()`; (c) `isPushSupported()` zwraca `false`, gdy `serviceWorker` lub `PushManager` nie istnieją.
- `tests/integration/push/send.integration.spec.ts`: zmiana wydarzenia w opublikowanym planie tworzy dokładnie jedno zadanie wysyłki na pielgrzymkę; odpowiedź `410` usuwa subskrypcję; seria pięciu edycji w 10 minut daje jedno powiadomienie (grupowanie).
- Test negatywny: odmowa zgody nie tworzy wpisu i nie pokazuje ponownie pytania; payload nie zawiera wzorców danych osobowych (e-mail, telefon, nazwisko) — asercja na treść.
- Komenda: `npm run test -w @ordynariat/web -- push` oraz `npm run test:integration -- push`.

**Kryteria akceptacji:**
- [ ] ADR-0012 jest zatwierdzony i wskazuje zakres danych wysyłanych do serwisu push.
- [ ] Przełącznik jest domyślnie wyłączony, a zgoda zbierana wyłącznie po kliknięciu.
- [ ] Powiadomienie dociera po zmianie planu i nie zawiera danych osobowych.
- [ ] Wygasłe subskrypcje są usuwane automatycznie, a wyrejestrowanie działa natychmiast.
- [ ] Na iOS przed instalacją PWA widoczna jest instrukcja, a nie niedziałający przełącznik.

**Dowód wykonania (wymagany w PR):**
- Link do zatwierdzonego ADR-0012 (commit `docs(adr): 0012 powiadomienia push` PRZED commitem z implementacją).
- `npm run test -w @ordynariat/web -- push` i `npm run test:integration -- push` → wklejone wyniki.
- Zrzut ekranu powiadomienia na telefonie oraz zrzut ekranu instrukcji dla iOS.
- Wklejony payload powiadomienia (bez danych osobowych).

**ADR:** **wymaga nowego ADR-0012 przed implementacją**: powiadomienia push (zakres danych w payloadzie, przetwarzanie poza EOG przez serwisy push, podstawa prawna, sposób wycofania zgody, obsługa iOS). Uzupełniająco: ADR-0005 pkt 4 (kolejka i service worker), ADR-0010 pkt 2 i 10 (minimalizacja, transfer poza EOG).
**Ryzyka / uwagi:** Wysyłka przez zewnętrzny serwis push oznacza, że endpoint urządzenia i treść powiadomienia przechodzą przez infrastrukturę dostawcy (Google/Mozilla/Apple) — dlatego payload musi być minimalny, a zgoda odwoływalna. Ograniczenie iOS (tylko PWA dodana do ekranu głównego) musi być widoczne w UI, żeby nie wyglądało na błąd aplikacji. Nie dodawaj powiadomień marketingowych — wyłącznie zmiany planu.
