# ADR-0012: Powiadomienia push o zmianie planu pielgrzymki

- **Status:** Zatwierdzony
- **Data:** 2026-10-22
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/push-worker`, `apps/web/src/pwa`, `apps/web/vite.config.ts`, `apps/api/migrations/1751001000_push_notifications.js`, `apps/api/hooks/pushNotifications.pb.js`, `packages/api-client/src/repositories/pushSubscriptionsRepo.ts`, `infra/docker/docker-compose.yml`, `docs/architecture/model-danych.md`, `docs/architecture/rodo.md`
- **Realizuje:** [ADR-0002](0002-backend-pocketbase.md) (model danych), [ADR-0005](0005-pwa-offline-first.md) (service worker, `registerType: 'prompt'`), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (zgody, retencja, rejestr czynności), [ADR-0011](0011-pocketbase-0-40-ustalenia.md) (ograniczenia JSVM PocketBase 0.40.5)
- **Blokuje implementację:** zadanie `C-03` (epik E5)

## Kontekst

Pielgrzym dowiaduje się o zmianie planu dopiero na miejscu zbiórki. Aplikacja jest
PWA, więc jedynym mechanizmem powiadomienia działającym przy zamkniętej aplikacji
jest **Web Push**. Plan zmienia się w trakcie pielgrzymki — organizator poprawia
godzinę mszy, zmienia miejsce postoju, dodaje punkt wody — i informacja musi dotrzeć
wcześniej, zanim grupa wyjdzie.

Trzy rzeczy wymuszają decyzję **przed** kodem (AGENTS.md § 10.1):

1. **Model danych.** Powiadomienie wymaga trwałego rekordu subskrypcji. To nowa
   kolekcja zawierająca dane osobowe (identyfikator subskrypcji jest powiązany
   z użytkownikiem), więc potrzebne są: migracja, reguły dostępu, test negatywny
   („A nie widzi B", ADR-0006 pkt 2) i wpis w rejestrze czynności przetwarzania.
2. **Nowy cel przetwarzania danych.** `push_subscriptions` to nowa kategoria danych
   osobowych — zgoda na powiadomienia jest odrębna od zgody na zapis na pielgrzymkę
   i nie może być domyślnie włączona (ADR-0010 pkt 3).
3. **Zmiana strategii service workera.** Zadanie `P-01` buduje service workera w trybie
   `generateSW` (`vite-plugin-pwa`), który **nie pozwala** dopisać własnej logiki —
   nie da się w tym trybie zarejestrować `self.addEventListener('push', ...)`.
   Wymagane jest przejście na `injectManifest`, czyli własne źródło service workera
   i ręczne utrzymanie reguł cache z `P-03`.

Ograniczenia techniczne (ustalone w [ADR-0011](0011-pocketbase-0-40-ustalenia.md) i
[`docs/recon/04-backend-eval.md`](../recon/04-backend-eval.md) § 6 pkt 12):

- JSVM PocketBase to sandbox: brak npm, `require()` ładuje wyłącznie pliki lokalne.
  `$security` daje AES i `hs256`, ale **nie** ECDH ani ES256, których wymaga Web Push
  (RFC 8291: ECDH P-256 + AES128GCM + podpis ES256; RFC 8292: VAPID).
- Wysyłka szyfrowanej paczki musi zatem działać w Node, a PocketBase może jedynie
  **zapisać** wiadomość do kolejki. Hook w JSVM **nie** może naliczać ani wysyłać.
- iOS: Web Push działa wyłącznie w PWA dodanej do ekranu głównego (iOS/iPadOS 16.4+)
  i tylko po uruchomieniu z ikony. W Safari oraz na starszych systemach powiadomienia
  nie działają wcale (ADR-0005, „Neutralne").
- Web Push wymaga pary kluczy VAPID — nowego sekretu w infrastrukturze
  (AGENTS.md § 5: sekretów nie ma w repozytorium).

Kwestia prawna, którą trzeba rozstrzygnąć jawnie, zamiast przemilczeć: **adres
endpointu push należy do podmiotu trzeciego** (Google/Firefox, Mozilla, Apple).
Dostawca widzi adres IP użytkownika, adres subskrypcji i czas wysyłki. Treść
powiadomienia jest zaszyfrowana end-to-end (RFC 8291), ale **metadane nie**.
ADR-0010 pkt 10 zabrania transferu poza EOG — dlatego potrzebny jest świadomy,
udokumentowany wyjątek, a nie brak wpisu w rejestrze.

## Decyzja

**Przyjmujemy natywne Web Push (RFC 8291/8292) z kluczami VAPID jako jedyny
mechanizm powiadomień, z wysyłką poza PocketBase (dedykowana usługa
`apps/push-worker`), z treścią powiadomienia ograniczoną do zmian planu i z opcją
zgody wyrażoną świadomie przez użytkownika.**

### 1. Zakres powiadomień

Powiadomienia dotyczą **wyłącznie zmian planu opublikowanej pielgrzymki**: nowe
wydarzenie, zmiana godziny, zmiana miejsca, zmiana tytułu wydarzenia.
**Nie ma** powiadomień marketingowych, przypomnień o zapisach, przypomnień
o płatności ani wiadomości systemowych. Zmiana w treści pielgrzymki, do której
użytkownik nie jest zapisany, nie generuje powiadomienia.

### 2. Kolekcje i pola

| Kolekcja | Pola | Dostęp |
| --- | --- | --- |
| `push_subscriptions` | `user` (relation → `users`, wymagane), `pilgrimage` (relation → `pilgrimages`, wymagane), `endpoint` (text, wymagane, **unikalny indeks**), `p256dh` (text, wymagane), `auth` (text, wymagane), `user_agent` (text, opcjonalne), `consent_version` (text, wymagane), `consent_at` (date, wymagane) | wyłącznie właściciel: `user = @request.auth.id`; organizator **nie** widzi treści subskrypcji |
| `push_outbox` | `pilgrimage` (relation, wymagane), `event` (relation → `events`, opcjonalne), `title` (text, wymagane), `body` (text, wymagane), `url` (text, wymagane), `attempts` (number, domyślnie 0), `last_error` (text), `sent_at` (date) | brak dostępu przez API dla roli `user` (reguły puste); zapis wyłącznie przez hook, odczyt i aktualizacja przez konto techniczne workera |

`endpoint` ma unikalny indeks, żeby ponowne włączenie powiadomień na tym samym
urządzeniu **nie tworzyło** drugiego wiersza (upsert po `endpoint`).
Sekcja `push_subscriptions` w [`docs/architecture/model-danych.md`](../architecture/model-danych.md)
§ 3.11.1 wymaga uzupełnienia o `consent_version` i `consent_at` oraz o **wymagane**
`pilgrimage` (dziś model opisuje je jako opcjonalne) — ten ADR jest podstawą tej
zmiany.

### 3. Zgoda

1. Zgoda na powiadomienia jest **odrębna** od zgody na przetwarzanie danych w celu
   zapisu i **nigdy nie jest zaznaczona domyślnie**. Przełącznik w ustawieniach
   (ekran `F-20`) domyślnie jest wyłączony.
2. `Notification.requestPermission()` wywołujemy **wyłącznie po geście użytkownika**
   (przełączenie przełącznika). Nigdy przy starcie aplikacji.
3. Zapisujemy **wersję treści zgody** (`consent_version`) i **znacznik czasu**
   (`consent_at`) — bez nich nie da się wykazać, na co użytkownik się zgodził
   (ADR-0010 pkt 3, [`rodo.md`](../architecture/rodo.md) § 4).
4. **Podstawa prawna:** zgoda (art. 6 ust. 1 lit. a RODO) — projektowana podstawa,
   która **wymaga zatwierdzenia przez administratora danych** (Ordynariat Polowy WP)
   przed uruchomieniem produkcyjnym. Zgodnie z `R-01` nie wpisujemy do `rodo.md`
   podstawy prawnej, która nie została zatwierdzona; do czasu zatwierdzenia funkcja
   pozostaje **wyłączona** (brak kluczy VAPID = brak funkcji, nie błąd startu).
5. Treść klauzuli o powiadomieniach jest częścią tekstu zgody pielgrzymki
   (`pilgrimages.privacy_policy_url`) — system nie wymyśla treści prawnej za
   administratora (ADR-0010 pkt 3).

### 4. Retencja

| Dane | Okres | Mechanizm |
| --- | --- | --- |
| Rekord `push_subscriptions` | do wycofania zgody; **maksymalnie 12 miesięcy** od `pilgrimages.end_date` (zgodnie z `pilgrimages.retention_months`, ADR-0010 pkt 4) | zadanie cykliczne + kasowanie przy wyłączeniu powiadomień |
| Wiersze `push_outbox` | 30 dni po `sent_at`; wiersze niewysłane kasowane przy archiwizacji pielgrzymki | zadanie cykliczne workera |
| Subskrypcje martwe (`404`/`410` od dostawcy) | natychmiast po wykryciu | worker kasuje rekord |

`push_outbox` **nie zawiera danych osobowych** — to kolejka komunikatów o treści
wydarzeń, powiązana z pielgrzymką i wydarzeniem.

### 5. Dostawca i przekazywanie danych

1. **Dostawcą transportu są usługi powiadomień dostawców przeglądarek** (Google/Firefox,
   Mozilla, Apple) — to one wystawiają adres `endpoint`. Nie jest to dostawca,
   z którym mamy umowę, ani podmiot przetwarzający w naszym imieniu: treść
   powiadomienia jest dla niego **nieczytelna** (szyfrowanie end-to-end, RFC 8291).
2. **Nie używamy FCM ani OneSignal** — patrz „Rozważone alternatywy". Powód: FCM
   przenosi treść powiadomienia przez serwery Google (Google widzi treść), a OneSignal
   jest dodatkowym podmiotem przetwarzającym z własną telemetrią.
3. Do dostawcy ujawniamy wyłącznie: adres IP użytkownika, adres endpointu i czas
   wysyłki. **Treść powiadomienia nigdy nie zawiera danych osobowych**
   (zob. § 11, test prywatności w `C-03`).
4. Transfer metadanych poza EOG wymaga **wpisu w [`rodo.md`](../architecture/rodo.md) § 9**
   i zatwierdzenia administratora danych. Bez zatwierdzenia powiadomienia nie są
   włączane na produkcji.
5. Nie wykonujemy żadnych dodatkowych wywołań zewnętrznych API w związku z
   powiadomieniami — żadnej telemetrii, żadnych analityk (AGENTS.md § 5).

### 6. Wyłączenie przez użytkownika

1. Przełącznik w ustawieniach (`PushToggle`) — `data-testid="push-toggle"`.
2. Wyłączenie = `subscription.unsubscribe()` w przeglądarce **i** usunięcie rekordu
   z `push_subscriptions`. **Bez kontaktu z organizatorem** (ADR-0010 pkt 5).
3. Wyłączenie działa natychmiast: po usunięciu subskrypcji `push_outbox` nie ma do
   kogo wysłać — powiadomienia przestają docierać.
4. Dane nie są przechowywane „na zapas" do ponownego włączenia: ponowne włączenie
   tworzy nowy rekord z nową zgodą i nowym znacznikiem czasu.

### 7. Przeglądarki bez obsługi powiadomień

1. Brak `PushManager` w `window` albo brak `serviceWorker` → funkcja jest **ukryta**
   (`isPushSupported()` = `false`), żadna funkcja nie rzuca wyjątku.
2. iOS/iPadOS < 16.4 albo Safari bez trybu `display-mode: standalone` → przełącznik
   jest **nieaktywny** z instrukcją „Dodaj aplikację do ekranu głównego, aby włączyć
   powiadomienia" (`data-testid="push-ios-install"`). W tym stanie **nie wolno**
   wywoływać `Notification.requestPermission()`.
3. Aplikacja działa poprawnie bez powiadomień w każdym z tych przypadków —
   powiadomienia są dodatkiem, nie warunkiem korzystania z planu (ADR-0005).

### 8. Service worker: `generateSW` → `injectManifest`

1. Przechodzimy na `VitePWA({ strategies: 'injectManifest', srcDir: 'src/pwa', filename: 'sw.ts' })`.
2. Źródło service workera: `apps/web/src/pwa/sw.ts`. Reguły runtime caching z `P-03`
   przenosimy **bez zmian funkcjonalnych** — zmiana trybu nie może wyłączyć offline.
3. `registerType` zostaje `'prompt'` — nowy service worker czeka na decyzję użytkownika
   (ADR-0005 pkt 5).
4. `injectManifest.globPatterns` obejmuje `js`, `css`, `html`, `woff2`, `png`, `svg`
   i `webmanifest` — **bez** kafelków mapy (patrz [ADR-0013](0013-dostawca-kafelkow-mapy.md)).
5. Handlery `push` i `notificationclick` są częścią tego samego źródła; uszkodzony
   ładunek (`nie-json`) daje powiadomienie z tekstem zapasowym i **nie** rzuca wyjątku.

### 9. Klucze VAPID

1. Para kluczy powstaje raz: `npx web-push generate-vapid-keys`.
2. **Klucz prywatny żyje wyłącznie w `.env` na serwerze** — nigdy w repozytorium,
   nigdy w logach, nigdy w zrzutach ekranu (AGENTS.md § 5). Do przeglądarki trafia
   wyłącznie klucz publiczny (`VITE_VAPID_PUBLIC_KEY`).
3. `VAPID_SUBJECT` = adres kontaktowy administratora systemu (wymóg specyfikacji
   VAPID — identyfikuje nadawcę u dostawcy).
4. **Brak kluczy oznacza funkcję wyłączoną**, nie błąd startu aplikacji ani workera.
5. Rotacja: wygenerowanie nowej pary unieważnia dotychczasowe subskrypcje —
   użytkownik musi włączyć powiadomienia ponownie. Procedura rotacji i jej skutek
   opisuje `docs/architecture/operacje.md` § 9 (ten sam plik trzyma rotację
   `ICAL_TOKEN_SECRET`).

### 10. Architektura wysyłki

1. Nowy workspace `apps/push-worker` (`@ordynariat/push-worker`, `private: true`,
   `type: module`), usługa w `infra/docker/docker-compose.yml` zależna od `api`.
2. PocketBase **tylko zapisuje** do `push_outbox` (hook `onRecordAfterCreateSuccess`
   i `onRecordAfterUpdateSuccess` na kolekcji `events`). Cały zapis w `try/catch` —
   wyjątek w hooku nie może przerwać zapisu wydarzenia ani zwrócić błędu
   organizatorowi.
3. Worker czyta wiersze z pustym `sent_at`, grupuje je po pielgrzymce i wysyła
   **jedno** powiadomienie na pielgrzymkę na 15 minut (limit anty-lawinowy).
4. Parametry wysyłki: `TTL: 43200` s, `tag: "plan-<pilgrimageId>"` (nowsze
   powiadomienie zastępuje starsze), maksymalnie 5 prób; po błędzie rośnie
   `attempts` i zapisuje się `last_error`, `sent_at` zostaje puste.
5. Subskrypcje, które zwróciły `404` lub `410`, są kasowane.
6. Pętla co 60 s; tryb jednorazowy `--once` do testów i dowodu wykonania.
7. Testy workera wstrzykują zależności (`runOnce({ client, sender, logger, now })`),
   więc **nie wychodzą do sieci**.

### 11. Treść powiadomienia

Ładunek: `{ "title": "Zmiana planu", "body": "<liczba zmian> zmian w planie pielgrzymki",
"url": "/plan/<eventId>", "tag": "plan-<pilgrimageId>" }`.

**Żadnych danych osobowych** — bez imion i nazwisk uczestników, bez numerów
telefonu, bez adresów e-mail, bez danych o zdrowiu, bez danych kontaktowych
organizatora. Treść powiadomienia o wydarzeniu (tytuł, godzina, miejsce) pochodzi
z planu, który jest i tak publiczny dla uczestników zapisanych. Test prywatności
w `C-03` pilnuje tego wzorcem — to warunek bezpieczeństwa, nie kosmetyka.

### 12. Wpis w rejestrze czynności przetwarzania (`docs/architecture/rodo.md`)

Implementacja `C-03` **nie może** powstać bez jednoczesnego uzupełnienia
[`docs/architecture/rodo.md`](../architecture/rodo.md) — wymóg ADR-0010 pkt 11
(ten dokument aktualizowany jest w tym samym PR-ze, który zmienia model danych).
Zakres wpisów jest ustalony tym ADR-em:

| Miejsce | Co dopisać |
| --- | --- |
| § 2 rejestr czynności | nowy wiersz: cel „Powiadomienia o zmianie planu pielgrzymki"; osoby: pielgrzymi, którzy wyrazili zgodę; dane: identyfikator subskrypcji (`endpoint`), klucze kryptograficzne (`p256dh`, `auth`), `user_agent`, wersja i znacznik czasu zgody; podstawa: **`[PLANOWANE]`** — projektowana zgoda (art. 6 ust. 1 lit. a), do zatwierdzenia przez administratora danych; odbiorcy: usługi powiadomień dostawców przeglądarek (metadane); retencja: do wycofania zgody, maks. 12 mies. od `pilgrimages.end_date` |
| § 4 zgody | zgoda „Powiadomienia o zmianie planu" — pola `push_subscriptions.consent_version` i `consent_at`; checkbox nigdy domyślnie zaznaczony; wycofanie z poziomu konta, bez kontaktu z organizatorem |
| § 5 retencja | tabela retencji: subskrypcje — do wycofania zgody / maks. 12 mies. po zakończeniu pielgrzymki; `push_outbox` — 30 dni po wysyłce |
| § 8 analiza ryzyka | ryzyko: przechwycenie subskrypcji (kradzież urządzenia) → powiadomienie o zmianie planu trafia do niewłaściciela; mitygacja: wycofanie zgody jednym przełącznikiem, brak danych osobowych w treści, kasowanie subskrypcji po `404`/`410` |
| § 9 transfer poza EOG | nowy wiersz w tabeli dostawców: usługi Web Push dostawców przeglądarek — region UE: nie (Google/Apple) — umowa powierzenia: nie dotyczy (przepływ ograniczony do metadanych, treść szyfrowana) — decyzja: dopuszczone w zakresie metadanych, wymaga zatwierdzenia administratora danych |

Bez tych wpisów funkcja nie jest uruchamiana na produkcji.

### 13. Zależność `web-push` — odpowiedź na trzy pytania AGENTS.md § 7

| Pytanie | Odpowiedź |
| --- | --- |
| Czy da się rozwiązać bez nowej zależności? | Nie. Własna implementacja RFC 8291 to ECDH (P-256), AES128GCM i podpis ES256, plus JWT VAPID (RFC 8292) — ok. 300 linii kryptografii w JS, której nie da się utrzymywać bezpiecznie, w dodatku w środowisku, gdzie nie ma biblioteki kryptograficznej do testów porównawczych. |
| Jaki jest koszt? | `web-push` (MIT, utrzymywany, aktywny) — zależność **wyłącznie po stronie serwera** (`apps/push-worker`); **zero** bajtów w bundlu przeglądarki. Rozmiar workera jest nieistotny wobec 2 GB RAM serwera. |
| Kto to utrzyma? | Zespół projektu. Biblioteka jest de facto standardem Web Push w Node i jest utrzymywana aktywniej niż SDK PocketBase — ryzyko porzucenia oceniamy jako niskie; gdyby projekt przestał być utrzymywany, bibliotekę można wymienić bez zmiany kontraktu (punkt 10 definiuje interfejs `sender`). |

## Konsekwencje

### Pozytywne

- Pielgrzym dowiaduje się o zmianie planu **przed** wyjściem grupy, a nie na
  miejscu zbiórki — to główna wartość tego zadania.
- Architektura nie blokuje zapisu wydarzenia: hook dopisuje wiersz do kolejki,
  cała komunikacja sieciowa dzieje się w workerze. Awaria powiadomień nie
  przekłada się na organizatora.
- Treść powiadomienia jest zaszyfrowana end-to-end — dostawca transportu nie zna
  treści, a my nie przesyłamy do niego żadnych danych osobowych.
- Zgoda jest wyraźna, odwracalna jednym przełącznikiem i nie wymaga kontaktu
  z organizatorem — realizacja prawa do wycofania zgody w UI.
- Poniższy limit: brak kluczy VAPID = brak funkcji, więc wdrożenie nie może
  wywrócić aplikacji.

### Negatywne / koszty

- **Transfer metadanych poza EOG** (adres IP, adres endpointu, czas) do dostawców
  przeglądarek — to wyjątek z ADR-0010 pkt 10, wymagający zatwierdzenia
  administratora danych i wpisu w `rodo.md` § 9. Bez tego zgody funkcja nie działa
  na produkcji.
- **iOS to duża część użytkowników** (starsi użytkownicy, często na iPhone) —
  tam powiadomienia działają tylko w zainstalowanej PWA od wersji 16.4. Realna
  wartość funkcji jest więc mniejsza, niż sugeruje „powiadomienia push”, i UI
  musi to uczciwie komunikować.
- Przejście `generateSW` → `injectManifest` oznacza, że **reguły cache przestają
  być generowane** — są teraz w pliku, który ktoś musi utrzymywać ręcznie przy
  każdej zmianie Workboxa. Ryzyko: cicha regresja offline (test `T-11` tego pilnuje).
- Nowy proces (`push-worker`), nowy workspace, nowy sekret i nowe zmienne
  środowiskowe — operacyjnie to najdroższa część zadania.
- Zgoda na powiadomienia to osobny komunikat i osobne pole w bazie; brak zgody
  oznacza brak funkcji, co dla części użytkowników będzie źródłem zgłoszeń.

### Neutralne

- Kolejka `push_outbox` to nowa tabela, ale **bez danych osobowych** — to komunikaty
  o wydarzeniach, powiązane z pielgrzymką i wydarzeniem.
- `push_subscriptions` ma klucz obcy do `users`, więc usunięcie konta musi zadbać
  o kaskadę (ADR-0010 pkt 5: twarde usunięcie danych powiązanych).
- Web Push jest standardem przeglądarkowym — żadna dodatkowa aplikacja na telefonie
  użytkownika, w przeciwieństwie do aplikacji natywnej.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Firebase Cloud Messaging (FCM)** | Google staje się podmiotem przetwarzającym: przenosi **treść** powiadomienia przez swoje serwery (szyfrowanie end-to-end nie działa na FCM), wymaga projektu Google, konta i kluczy w konsoli Google. Transfer poza EOG bez umowy powierzenia. |
| **OneSignal** | Zewnętrzny podmiot przetwarzający z własną telemetrią i panelem marketingowym; dokładnie to, czego ADR-0010 zabrania. |
| **Wysyłka z hooka JSVM PocketBase** | Technicznie niemożliwe: `$security` nie udostępnia ECDH ani ES256, a sandbox nie ma npm (`docs/recon/04-backend-eval.md` § 6 pkt 12). |
| **Powiadomienia w service workerze generowanym przez `generateSW`** | Tryb nie pozwala dopisać własnego handlera `push` — bez niego nie ma obsługi zdarzenia push. Wymaga `injectManifest`, co i tak robimy. |
| **SMS / e-mail zamiast push** | SMS: koszt zmienny, dane osobowe w treści wiadomości, brak natychmiastowości w taniej taryfie. E-mail: wolniejszy, wymaga dodatkowej ścieżki wysyłki, którą mamy tylko dla OTP. |
| **SSE / WebSocket „na żywo”** | Działa tylko przy otwartej aplikacji — to nie rozwiązuje problemu „aplikacja zamknięta, a plan się zmienił”. |
| **Aplikacja natywna (Capacitor / React Native)** | Podwaja koszt utrzymania i wymaga sklepów; ADR-0005 odrzucił ten wariant dla całego produktu. |
| **Własny serwer Web Push (SSE + long-polling zamiast Web Push)** | Wymaga publicznego adresu IP, TLS i utrzymania połączeń; do tego dochodzi własna infrastruktura push zamiast standardu, który przeglądarki już mają. |
| **Powiadomienia o wszystkim (zapisy, płatności, marketing)** | Każde zwiększa szansę na wyłączenie powiadomień przez użytkownika i tworzy kolejne cele przetwarzania. Zakres ograniczamy do zmian planu. |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — PocketBase jako backend i źródło modelu danych
- [ADR-0005](0005-pwa-offline-first.md) — PWA offline-first, `registerType: 'prompt'`
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — zgody, retencja, zakaz transferu poza EOG, rejestr czynności
- [ADR-0011](0011-pocketbase-0-40-ustalenia.md) — ograniczenia JSVM PocketBase 0.40.5
- [ADR-0013](0013-dostawca-kafelkow-mapy.md) — polityka kafelków mapy (nie preloadujemy ich do service workera)
- Dokumentacja: [`docs/architecture/model-danych.md`](../architecture/model-danych.md) § 3.11.1 (kolekcje), [`docs/architecture/rodo.md`](../architecture/rodo.md) § 2, § 4, § 5, § 8, § 9 (wpisy wymagane przez § 12 tego ADR-u), [`docs/architecture/operacje.md`](../architecture/operacje.md) § 9 (rotacja kluczy VAPID)
- Weryfikacja: [`docs/recon/04-backend-eval.md`](../recon/04-backend-eval.md) § 6 pkt 12
- Issues: `C-03` (implementacja), `P-01` (service worker), `P-03` (reguły cache), `F-20` (przełącznik w ustawieniach), `B-06` (reguły dostępu), `D-01` (compose), `R-01` (rejestr czynności), `T-11` (test offline)
