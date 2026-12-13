# RODO — rejestr czynności przetwarzania i analiza ryzyka

> **Dokument obowiązkowy.** Realizuje [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).
> Aktualizowany **w tym samym Pull Requeście**, który zmienia model danych
> albo zakres zbieranych informacji. Jeśli dodajesz pole z danymi osobowymi,
> dopisujesz je tutaj — bez wyjątków.

> **Zastrzeżenie:** ten dokument jest technicznym rejestrem czynności przetwarzania
> prowadzonym przez zespół techniczny. **Nie zastępuje** oceny prawnej ani konsultacji
> z administratorem danych. Przed uruchomieniem produkcyjnym wymaga zatwierdzenia
> przez administratora danych (Ordynariat Polowy WP).

> **Wersja:** 1.5 (2026-12-09). Rejestr zmian i zatwierdzenie: § 12.

## 1. Role

| Rola | Kto |
| --- | --- |
| **Administrator danych** | Ordynariat Polowy Wojska Polskiego |
| **Podmiot przetwarzający** | Organizator pielgrzymki prowadzący zapisy w systemie |
| **Użytkownicy systemu** | pielgrzymi (konta własne) oraz organizatorzy (rola `admin`) |
| **Inspektor ochrony danych (IOD)** | nie wyznaczono — przy tej skali nie jest wymagany; kontakt przez administratora danych |

## 2. Rejestr czynności przetwarzania (art. 30 RODO)

| # | Cel przetwarzania | Kategorie osób | Kategorie danych | Podstawa prawna | Odbiorcy | Retencja |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Organizacja zapisu i korzystanie z aplikacji pielgrzyma | pielgrzymi (z kontem i bez), organizatorzy | `users`: `email`, `name`, `phone`, `active_pilgrimage`; `participants`: `first_name`, `last_name`, `email`, `phone`, `birth_date`, `address`, `shirt_size`, `group`, `status`, `notes`, `consent_processing`, `consent_image`, `consent_version`, `consent_at`; `favorites`: `user`, `pilgrimage`, `item_type`, `item_id`; `user_points`: `user`, `pilgrimage`, `name`, `lat`, `lng`, `note`; `pilgrimages`: `contact_name`, `contact_phone`, `contact_email`; `groups`: `leader_name`, `leader_phone`; `events`: `contact_name`, `contact_role`, `contact_phone`; treści organizatora: `songs`, `prayers`, `map_points`, `map_routes`, `plan_days` (bez danych osobowych uczestników) | zgoda (art. 6 ust. 1 lit. a) dla zapisu i danych kontaktowych; prawnie uzasadniony interes (art. 6 ust. 1 lit. f) dla obsługi własnych treści w aplikacji i kontaktu organizacyjnego | organizator pielgrzymki; dostawca hostingu (UE) | 12 mies. od `pilgrimages.end_date`; `favorites` i `user_points` usuwane z kontem w `R-04` |
| 2 | Opieka i bezpieczeństwo uczestników | pielgrzymi | `participants`: `health_notes` (art. 9), `emergency_contact_name`, `emergency_contact_phone`, `group`; `participants.consent_health` | **wyraźna zgoda (art. 9 ust. 2 lit. a)** | organizator, służby medyczne na trasie | 12 mies. od `pilgrimages.end_date` |
| 3 | Ubezpieczenie uczestników (jeśli wymagane) | pielgrzymi objęci ubezpieczeniem | `participants`: `pesel`, `first_name`, `last_name`, `birth_date`, `address`; flaga `pilgrimages.collect_pesel` | zgoda (art. 6 ust. 1 lit. a) / obowiązek umowny, wyłącznie gdy `pilgrimages.collect_pesel = true` | ubezpieczyciel | 12 mies. od `pilgrimages.end_date` |
| 4 | Uwierzytelnianie i bezpieczeństwo konta | wszyscy użytkownicy | `users`: `email`, `last_login_at`, `role`; `participants.consent_ip_hash`; `email_messages`: `to`, `template` (`otp`), `status`, `attempts`, `error`; `access_logs` (wpisy o charakterze bezpieczeństwa) | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) dla bezpieczeństwa systemu i rozliczalności; zgoda (art. 6 ust. 1 lit. a) dla skrótu IP jako dowodu zgody | dostawca poczty e-mail (podmiot przetwarzający, UE); administrator systemu | 12 mies. dla logów; `email_messages` 90 dni |
| 5 | Komunikacja organizacyjna | pielgrzymi, którzy wyrazili zgodę | `users`: `email`, `name`, `consent_marketing`; `participants`: `email`, `first_name`; `email_messages`: `to`, `template` (`enrollment_confirmation`, `reminder`), `status`, `attempts`, `error` | zgoda (art. 6 ust. 1 lit. a) | dostawca poczty e-mail (podmiot przetwarzający, UE) | do wycofania zgody; `email_messages` 90 dni |
| 6 | Dokumentacja wizerunkowa (jeśli dotyczy) | uczestnicy, którzy wyrazili zgodę | `participants.consent_image`; pliki wizerunku w `storage/` powiązane z pielgrzymką | zgoda (art. 6 ust. 1 lit. a) | organizator pielgrzymki | 12 mies. od `pilgrimages.end_date` |
| 7 | Audyt dostępu do danych osobowych | organizatorzy; użytkownicy jako podmioty wpisów | `access_logs`: `user`, `pilgrimage`, `action`, `record_count`, `created`; `security_events`: `email_masked`, `email_hash`, `ip_hash`, `count`, `occurred_at`; `retention_reports`: `scope_json`, `planned_for`, `executed_at`; `data_requests`: `user`, `kind`, `received_at`, `due_at`, `status`, `notes`; `deletion_tokens`: `user`, `token_hash`, `code_hash`, `expires_at`; `users.role` | prawnie uzasadniony interes (art. 6 ust. 1 lit. f), rozliczalność i bezpieczeństwo | administrator danych; administrator systemu | 12 mies. |
| 8 | Eksport iCal | pielgrzymi zapisani na pielgrzymkę; osoby posiadające token feedu | `pilgrimages.ical_token`; treść publiczna `plan_days` i `events`; skrót IP w logach dostępu do feedu | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) | dostawca hostingu (UE); aplikacje kalendarza użytkownika | 12 mies. od `pilgrimages.end_date`; token unieważniany przy archiwizacji |
| 9 | Powiadomienia push o zmianie planu ([ADR-0012](../adr/0012-powiadomienia-push.md)) | pielgrzymi, którzy wyrazili zgodę | `push_subscriptions`: `user`, `pilgrimage`, `endpoint`, `p256dh`, `auth`, `user_agent`, `consent_version`, `consent_at`; `push_outbox` (bez danych osobowych) | zgoda (art. 6 ust. 1 lit. a) | usługi powiadomień dostawców przeglądarek (metadane: adres IP, endpoint, czas) | do wycofania zgody; maks. 12 mies. od `pilgrimages.end_date`; `push_outbox` 30 dni po wysyłce |

| 10 | Anonimowa opinia o pielgrzymce i aplikacji oraz zgłoszenia błędów treści ([ADR-0024](../adr/0024-anonimowy-feedback-i-zgloszenia.md), [ADR-0025](../adr/0025-feedback-wymaga-logowania.md)) | osoby wysyłające opinię (po zalogowaniu; rekord bez powiązania z kontem) | `feedback`: `message`, opcjonalne `song_slug`, `song_title`, `university`, `university_other`, `gender`, `age`; **bez** `user`, `pilgrimage`, IP i tokenu | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) - poprawa jakości i bezpieczeństwo treści | administrator danych; dostawca hostingu (UE) | 12 mies. |

| 11 | Konfiguracja anonimowej opinii | — | `feedback_settings`: `anonymous_enabled` (flaga techniczna; brak danych osobowych) | nie dotyczy — brak danych osobowych | administrator systemu | do usunięcia konfiguracji |

| 12 | Nawigacja do punktu („Nawiguj", [ADR-0031](../adr/0031-nawigacja-natywne-aplikacje-map.md)) | pielgrzymi korzystający z mapy | współrzędne celu (`lat`, `lng`) i nazwa punktu — wyłącznie po kliknięciu; brak transferu w tle, geolokalizacja użytkownika nie opuszcza urządzenia | działanie użytkownika na jego żądanie (wywołanie zewnętrznej aplikacji map, jak eksport iCal w wierszu 8) | aplikacja map użytkownika; po kliknięciu Apple / Google (USA, poza EOG) — ocena dopuszczalności po stronie administratora danych | nie dotyczy — brak zapisu; transfer jednorazowy po kliknięciu |

| 13 | Czat pielgrzymki (pokoje grup/pielgrzymki, prywatne 1-na-1, przypięcia, wyciszenia, powiadomienia) ([ADR-0048](../adr/0048-czat-pielgrzymki.md), [ADR-0049](../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md)) | uczestnicy pielgrzymki, opiekunowie, organizatorzy | `chat_rooms`: `pilgrimage`, `group`, `room_type`, `dm_participants`, `dm_labels`, `name`, `description`; `chat_messages`: `room`, `author`, `author_name`, `ciphertext`, `iv`, `key_version` (treść szyfrowana end-to-end, ADR-0060; `body` tylko dla wiadomości sprzed szyfrowania), `type`, `reply_to`, `mentions`, `attachments`, `link_urls`, `poll`, `pilgrimage`, `group`; `chat_reactions`, `chat_polls`, `chat_poll_votes`; `chat_pins`: `kind`, `title`, `body`, `expires_at`, `author_name`; `chat_room_prefs`: `room`, `user`, `muted`; `chat_push_outbox` (`message`; dla wzmianek `cipher_preview`: szyfrogram treści, IV, wersja klucza, identyfikator autora — dostawca push widzi tylko szyfrogram; usunięcie wiadomości kasuje niewysłane wiersze, [ADR-0063](../adr/0063-czat-nagrobek-wyszukiwanie-wzmianki-push.md)); `chat_user_keys` (klucz publiczny), `chat_key_backups` (kopia klucza prywatnego zaszyfrowana kodem odzyskiwania), `chat_room_keys` (klucze pokoi opakowane kluczem publicznym członka); katalog DM zwraca wyłącznie `Imię N.` bez e-maila i prywatnego telefonu | zgoda i/lub prawnie uzasadniony interes (art. 6 ust. 1 lit. a, f) – komunikacja organizacyjna uczestników | uczestnicy pokoju (w `direct` wyłącznie para rozmówców, bez dostępu organizatora); dostawca hostingu (UE); usługi push dostawców przeglądarek | zgodnie z retencją pielgrzymki; wygasłe `chat_pins` wg terminu (`24h`/`7d`/`30d`); `chat_push_outbox` 24 h; cache lokalny TTL 7 dni / czyszczenie przy wylogowaniu i usunięciu konta |
| 14 | Asystent AI przez OpenRouter, na wniosek użytkownika ([ADR-0064](../adr/0064-asystent-ai-lokalny-model-openrouter-rag.md)) | użytkownicy, którzy sami włączyli OpenRouter | treść pytań i odpowiedzi wpisana przez użytkownika; klucz API OpenRouter i wersja zgody — wyłącznie w `localStorage` i IndexedDB urządzenia, bez zapisu w PocketBase, logach i kolejce offline | zgoda użytkownika (art. 6 ust. 1 lit. a) wyrażona w aplikacji przed pierwszym użyciem; przekazanie wykonuje przeglądarka użytkownika jego własnym kluczem | OpenRouter i wybrany przez użytkownika dostawca modelu (poza aplikacją; serwer aplikacji nie pośredniczy) | historia w urządzeniu: bieżąca rozmowa i archiwum do 20 rozmów ([ADR-0081](../adr/0081-historia-rozmow-asystenta.md)) do usunięcia wpisu, wyłączenia lub wylogowania; po stronie OpenRoutera według jego regulaminu |
| 15 | Lokalizacja w asystencie: najbliższe punkty mapy i odległości ([ADR-0077](../adr/0077-asystent-narzedzia-na-urzadzeniu-i-karty.md) pkt 2) | pielgrzymi, którzy w trybie lokalnym asystenta poprosili o punkty w pobliżu | pozycja urządzenia (`lat`, `lng`) z `navigator.geolocation`, trzymana wyłącznie w pamięci modułu; używana tylko przez 2 minuty od ustalenia; do modelu lokalnego trafiają nazwy punktów, kategorie i odległości zaokrąglone do 10 m; pozycja nie jest zapisywana w PocketBase, IndexedDB ani logach; wynik narzędzia nie trafia do historii, ale tekst odpowiedzi może zawierać nazwę punktu i odległość zaokrągloną do 10 m (historia asystenta w IndexedDB, jak w wierszu 14) | **do potwierdzenia przez administratora danych**: podstawa prawna (zgoda, art. 6 ust. 1 lit. a, albo działanie na żądanie użytkownika jak w wierszu 12) i ujęcie w tym rejestrze | nie dotyczy: pozycja nie opuszcza urządzenia, brak odbiorców | pamięć modułu: pozycja nie jest używana po 2 minutach, ale zostaje w pamięci do następnego udanego ustalenia albo przeładowania strony; wynik narzędzia (nazwy, odległości) zostaje tylko w pamięci bieżącej rozmowy do „Nowa rozmowa” albo przeładowania strony, bez zapisu w historii IndexedDB; aplikacja nie zapamiętuje odmowy ani błędów |
| 16 | Opcjonalny provider AI Cloudflare Workers AI — czat, OCR/tłumaczenie, transkrypcja mszy ([ADR-0080](../adr/0080-cloudflare-workers-ai-provider.md)) | zalogowani pielgrzymi, którzy wyrazili zgodę na model chmurowy | treść zapytań asystenta, tekst/zdjęcie do OCR i tłumaczenia lub krótkie segmenty audio (16 kHz) przekazywane przez proxy PocketBase; `ai_provider_settings` zawiera wyłącznie techniczną konfigurację i zaszyfrowany klucz serwerowy (bez danych pielgrzymów); brak zapisu promptów, audio i obrazów w bazie oraz logach | zgoda użytkownika (art. 6 ust. 1 lit. a) wyrażona w aplikacji przed pierwszym użyciem chmury | Cloudflare, Inc. (Workers AI; deklaracja Zero Data Retention i brak trenowania modeli na danych dla standardowych żądań; wymaga potwierdzenia DPA przed produkcją) | brak retencji promptów/audio po stronie serwera aplikacji; historia rozmów asystenta w IndexedDB urządzenia do wylogowania lub „Nowa rozmowa” |

## 3. Minimalizacja — czego NIE zbieramy

| Nie zbieramy | Dlaczego |
| --- | --- |
| PESEL domyślnie dla wszystkich | niepotrzebny do organizacji pielgrzymki; pole istnieje, ale włączane per pielgrzymka (`pilgrimages.collect_pesel`) |
| Numeru dowodu osobistego | brak celu przetwarzania |
| Danych o wyznaniu | **szczególna kategoria** — w kontekście pielgrzymki religijnej jest to dana wrażliwa; system jej nie przechowuje jawnie |
| Pełnego adresu IP w logach | wystarczy skrót do celów bezpieczeństwa |
| Danych biometrycznych, wizerunku bez zgody | brak podstawy prawnej |
| Powiązania opinii z kontem, pielgrzymką lub jednostką | ankieta ma być anonimowa; rekord `feedback` nie ma `user`, `pilgrimage`, IP ani tokenu |
| Danych osób trzecich poza kontaktem alarmowym | kontakt alarmowy jest wskazywany przez samego uczestnika |

## 4. Zgody — sposób realizacji technicznej

| Zgoda | Pole w bazie | Wymagana? | Kiedy zbierana |
| --- | --- | --- | --- |
| Przetwarzanie danych w celu zapisu | `participants.consent_processing` | **tak** | formularz zapisu |
| Dane o zdrowiu (art. 9) | `participants.consent_health` | tak, **jeśli** wypełniono `health_notes` | osobny, niezaznaczony domyślnie checkbox |
| Wizerunek | `participants.consent_image` | nie | formularz zapisu |
| Komunikacja informacyjna | `users.consent_marketing` | nie | rejestracja / konto |

**Zgody to pola rekordu `participants`, nie kolekcja.** Rejestr zgód tworzą pola
`consent_processing`, `consent_health`, `consent_image`, `consent_version`,
`consent_at` i `consent_ip_hash` w rekordzie `participants`. **Nie istnieje**
kolekcja `consents` i nie wolno jej tworzyć — jedno źródło prawdy to
[`model-danych.md`](model-danych.md) § 3.4. Nazwa „kolekcja zgód" w innych
dokumentach jest opisowa i nie zmienia tego ustalenia.

**Wymagania techniczne zgód:**

1. Checkbox zgody **nigdy** nie jest zaznaczony domyślnie.
2. Zapisujemy **wersję treści** zgody (`consent_version`), nie tylko fakt jej wyrażenia —
   inaczej nie da się wykazać, na co użytkownik się zgodził.
3. Zapisujemy **znacznik czasu** (`consent_at`).
4. Zapisujemy **skrót** IP (`consent_ip_hash`), nie pełny adres.
5. Wycofanie zgody jest możliwe z poziomu konta i **nie wymaga kontaktu z organizatorem**.
6. Treść klauzul informacyjnych jest konfigurowalna per pielgrzymka
   (`pilgrimages.privacy_policy_url`); system nie wymyśla treści prawnych za administratora.

## 5. Okresy retencji i automatyczne usuwanie

| Kategoria | Okres | Mechanizm |
| --- | --- | --- |
| Dane uczestnika | 12 mies. od `pilgrimages.end_date` (konfigurowalne w dół, nie w górę) | zadanie cykliczne, raport przed usunięciem |
| Logi dostępu do danych osobowych | 12 mies. | zadanie cykliczne |
| Logi uwierzytelniania | 12 mies. | zadanie cykliczne |
| Kody OTP (`_otps`) | automatycznie po wygaśnięciu (15 min) | cron PocketBase |
| Kolejka e-maili | 90 dni | zadanie cykliczne |
| Wiadomości i metadane czatu | zgodnie z retencją pielgrzymki (maks. 12 mies. od `end_date`) | eksport/usunięcie konta + retencja pielgrzymki |
| `chat_push_outbox` | 24 h | zadanie cykliczne (retention) |
| Cache czatu (IndexedDB, urządzenie) | TTL 7 dni, max 50/pokój | klient; czyszczenie przy wylogowaniu/usunięciu konta |
| Migawka danych osobowych offline (kontakty, dokumenty; localStorage, urządzenie) | do wylogowania, usunięcia konta albo zastąpienia inną pielgrzymką; jedna pielgrzymka naraz | klient: nadpisanie przy otwarciu ekranu online, czyszczenie przy wylogowaniu |
| Backupy | 7 dni / 4 tyg. / 12 mies. | rotacja w `infra/scripts/retention.sh` (`D-15`-`D-17`) |
| Raporty retencyjne (`retention_reports`) | 24 mies. | raport jest nieodwracalnym dowodem procesu; usuwany zadaniem cyklicznym po 24 mies. |
| Wnioski osób (rejestr) | 24 mies. | rejestr w panelu organizatora; wpis usuwany po 24 mies. od zamknięcia wniosku |
| Subskrypcje push (`push_subscriptions`) | do wycofania zgody; maks. 12 mies. od `pilgrimages.end_date` | kasowanie przy wyłączeniu powiadomień + zadanie cykliczne; martwe subskrypcje (`404`/`410`) usuwane natychmiast przez workera |
| Kolejka powiadomień (`push_outbox`, bez danych osobowych) | 30 dni po `sent_at`; wiersze niewysłane kasowane przy archiwizacji pielgrzymki | zadanie cykliczne workera |
| Anonimowe opinie i zgłoszenia (`feedback`) | 12 mies. | zadanie cykliczne lub ręczne czyszczenie w panelu; rekordy nie są powiązane z kontem |

**Zasada bezpieczeństwa procedury usuwania:** zadanie najpierw **raportuje liczbę
rekordów do usunięcia** i wysyła raport, a usuwa dopiero po 30 dniach karencji
(albo po jawnym potwierdzeniu administratora). Chroni to przed usunięciem danych
przez literówkę w konfiguracji.

## 6. Prawa osób, których dane dotyczą

| Prawo | Realizacja w systemie | Kto |
| --- | --- | --- |
| Dostęp do danych (art. 15) | ekran „Moje konto" pokazuje wszystkie dane uczestnika | sam użytkownik |
| Sprostowanie (art. 16) | edycja danych w „Moim koncie"; część pól może wymagać kontaktu z organizatorem | użytkownik / organizator |
| Usunięcie (art. 17) | przycisk „Usuń konto" — twarde usunięcie rekordu i danych powiązanych | użytkownik (potwierdzenie dwuetapowe) |
| Ograniczenie (art. 18) | organizator może oznaczyć uczestnika jako `cancelled` bez usuwania historii | organizator |
| Przenoszenie (art. 20) | eksport własnych danych do JSON | użytkownik |
| Sprzeciw (art. 21) | wycofanie zgody na komunikację | użytkownik |
| Skarga do organu | informacja w klauzuli informacyjnej | — |

Wszystkie działania z tabeli są dostępne samoobsługowo w aplikacji pielgrzyma:
„Moje konto” → „Moje dane i zgody” (eksport JSON, lista zgód z wersją i datą,
wycofanie zgody, usunięcie konta z potwierdzeniem e-mail i kodem OTP). Eksport
zawiera wyłącznie dane zalogowanego użytkownika i nie jest zapisywany w logach.

**Termin:** wniosek realizowany bez zbędnej zwłoki, nie później niż **30 dni**.
Brak odpowiedzi w tym terminie jest błędem procesu i wymaga eskalacji do administratora danych.

## 7. Bezpieczeństwo przetwarzania (art. 32)

| Środek | Realizacja | Status |
| --- | --- | --- |
| Szyfrowanie w tranzycie | HTTPS wymuszony, HSTS, Caddy | zrealizowane w repo: `R-06` (`infra/caddy/Caddyfile`, test E2E); wdrożenie `D-04` po stronie serwera |
| Szyfrowanie w spoczynku | szyfrowanie wolumenu dysku + szyfrowane backupy | do zrobienia: `D-16`; szyfrowanie wolumenu to konfiguracja serwera |
| Kontrola dostępu | reguły PocketBase per rekord + rola `admin` | zrealizowane: `B-06` (migracja 1751000400, testy reguł) |
| Rozdzielenie danych między pielgrzymkami | pole `pilgrimage` + testy negatywne | zrealizowane: `B-06`, `T-06`, `R-11` (`penetration.test.mjs`) |
| Minimalizacja uprawnień | organizator nie ma konta superusera | [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| Rejestrowanie dostępu | kolekcja `access_logs` | zrealizowane: `B-11` (`accessLog.pb.js`) |
| Maskowanie danych w logach | e-maile jako `j***@example.com`, brak kodów OTP w logach | zrealizowane: `R-05` (`logging/maskEmail.ts`, `check-logs.mjs`, test `logs-no-otp`) |
| Kopie zapasowe | dwuwariantowy backup, retencja, test odtworzenia kwartalnie | do zrobienia: `D-15`–`D-17` |
| Bezpieczeństwo aplikacji — nagłówki i CSP | CSP bez `unsafe-inline` dla skryptów, HSTS, Permissions-Policy | do zrobienia: `R-06` |
| Ochrona przed XSS | escapowanie popupów mapy, zakaz `v-html`, sanityzacja treści | zrealizowane: `R-07` (`sanitizeRichText`, `RichText.vue`, reguła ESLint) |
| Ochrona przed nadużyciem OTP | limity per e-mail i per IP, monitoring | zrealizowane: `R-08` (migracja limitera, `security_events`, testy abuse) |
| Brak enumeracji kont | identyczna odpowiedź `request-otp` | zrealizowane: `R-09` (`no-enumeration.test.mjs`, mediana ≤ 50 ms) |
| Rejestrowanie i wycofywanie zgód | pola `consent_*` w `participants` | zrealizowane: `R-02` (`consent.pb.js`, `ConsentCheckbox.vue`, testy zgód); samoobsługa w „Moim koncie” (`F-11`) |
| Skanowanie podatności | zależności npm, obrazy, licencje | zrealizowane w repo: `R-12` (`security.yml`, `podatnosci.md`); wymaga przebiegu CI |
| Reakcja na incydenty | procedura art. 33–34, rejestr, szablony | do zrobienia: `R-13` |
| Rotacja sekretów | inwentarz, kalendarz, weryfikacja | zrealizowane: `R-14` (`sekrety.md`, `check-secrets.mjs`) |
| Retencja i prawa osób | raport przed usunięciem, karencja 30 dni, eksport i usunięcie | zrealizowane: `R-03`, `R-04` (`retention.pb.js`, `gdpr.pb.js`, testy) |

> **Numeracja zadań backupu:** w E7 zadania backupu mają numery `D-15`–`D-17`
> (`D-15` skrypt, `D-16` szyfrowanie i retencja, `D-17` test odtworzenia).
> Numery `D-11`–`D-13` oznaczają odpowiednio rollback, publikację obrazów
> i środowisko staging.

### 7.1 Świadomie przyjęty dług techniczny

| Dług | Ryzyko | Plan spłaty |
| --- | --- | --- |
| Baza SQLite nie jest szyfrowana na poziomie aplikacji | dostęp do pliku = dostęp do danych | szyfrowanie wolumenu + ograniczenie dostępu do serwera; rewizja przy wzroście skali |
| Token sesji w `localStorage` | XSS = przejęcie sesji | CSP, brak `v-html`, przegląd zależności; rozważyć cookie `HttpOnly` |
| Brak MFA dla organizatorów | przejęcie skrzynki organizatora = dostęp do listy uczestników | OTP jest jedynym czynnikiem; rozważyć potwierdzenie kodem przy operacjach masowych |

## 8. Analiza ryzyka (uproszczona, dla zakresu systemu)

| Ryzyko | Prawdopodobieństwo | Wpływ | Mitygacja |
| --- | --- | --- | --- |
| Wyciek listy uczestników przez błąd reguł dostępu | średnie | **wysokie** | testy negatywne dla każdej kolekcji; przegląd reguł w PR |
| Przejęcie konta przez przejęcie skrzynki e-mail | średnie | wysokie | limity OTP, krótki czas życia kodu, powiadomienie o nowym logowaniu |
| Utrata danych przez brak/awarię backupu | średnie | **wysokie** | dwa warianty backupu, kwartalny test odtworzenia |
| Spam/spamowanie przez endpoint OTP | wysokie | średnie | limity per e-mail i IP, monitoring |
| Nieautoryzowany dostęp do serwera | niskie | **wysokie** | SSH z kluczem, brak panelu `/_/` publicznie, firewall, aktualizacje |
| Błąd ludzki — edycja cudzej pielgrzymki | średnie | średnie | zawsze widoczny kontekst pielgrzymki; log dostępu |
| Dane osobowe w repozytorium | niskie | wysokie | zakaz w `AGENTS.md`, dane fikcyjne w seedach, test wykrywający (`T-13`) |
| Brak realizacji prawa do usunięcia w terminie | średnie | średnie | funkcja w panelu + monitoring zaległych wniosków |

## 9. Transfer danych poza EOG

**Zakazany.** Wymagania dla dostawcy wysyłki e-mail:

1. Przetwarzanie danych w UE **albo** ważne standardowe klauzule umowne (SCC),
2. umowa powierzenia przetwarzania podpisana przed uruchomieniem produkcji,
3. brak wykorzystywania danych do trenowania modeli,
4. region serwerów możliwy do wskazania w konfiguracji.

Wybór dostawcy i jego uzasadnienie odnotowujemy tutaj **przed** wdrożeniem produkcji
(zadanie [`R-10`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-10--dostawca-e-mail-zgodny-z-rodo-spf-dkim-dmarc-umowa-powierzenia)).
Na dziś: **nie wybrano dostawcy i nie podpisano umowy powierzenia** — to blokada
uruchomienia produkcji. Nie wpisujemy numeru umowy ani daty, dopóki umowa nie zostanie
faktycznie podpisana.

> **BLOKADA PRODUKCJI.** Uruchomienie produkcji bez podpisanej umowy powierzenia
> przetwarzania jest niedozwolone. Status i dokument decyzyjny: [`poczta.md`](poczta.md)
> oraz zadanie [`R-10`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-10--dostawca-e-mail-zgodny-z-rodo-spf-dkim-dmarc-umowa-powierzenia).

| Dostawca | Region UE | Umowa powierzenia | Decyzja |
| --- | --- | --- | --- |
| **DO DECYZJI CZŁOWIEKA** — nie wybrano | do potwierdzenia | **nie podpisano** | **BLOKADA PRODUKCJI** — wybór, weryfikacja i umowa w zadaniu `R-10`; szczegóły w [`poczta.md`](poczta.md) |
| Usługi Web Push dostawców przeglądarek `[PLANOWANE]` | nie dotyczy — przepływ obejmuje wyłącznie metadane | nie dotyczy — treść powiadomienia jest szyfrowana end-to-end | dopuszczone wyłącznie w zakresie metadanych (adres IP, endpoint, czas); wymaga zatwierdzenia administratora danych przed włączeniem `C-03` ([ADR-0012](../adr/0012-powiadomienia-push.md)) |
| OpenRouter (asystent AI, [ADR-0064](../adr/0064-asystent-ai-lokalny-model-openrouter-rag.md)) | nie — dostawca spoza EOG | nie dotyczy — administrator nie przekazuje danych; użytkownik wysyła je sam, własnym kluczem, po ostrzeżeniu i zgodzie | domyślnie wyłączone; domyślny asystent działa lokalnie w urządzeniu; **do zatwierdzenia przez administratora danych** |
| Cloudflare Workers AI (opcjonalny fallback, [ADR-0080](../adr/0080-cloudflare-workers-ai-provider.md)) | zależy od węzła edge / przetwarzania globalnego | **do podpisania / potwierdzenia DPA** przed włączeniem produkcyjnym | opcjonalne, za zgodą użytkownika; deklaracja ZDR i brak trenowania modeli; bez PII w promptach i bez logowania treści po stronie serwera |

## 10. Naruszenia ochrony danych (art. 33–34)

Procedura w razie podejrzenia naruszenia:

1. **Powstrzymaj** rozprzestrzenianie (unieważnij tokeny/klucze, wyłącz dostęp).
2. **Zabezpiecz dowody** — logi, zrzuty, znaczniki czasu. Nie „sprzątaj" przed analizą.
3. **Oceń ryzyko** dla praw i wolności osób: jakie dane, ile osób, czy zaszyfrowane.
4. **Zgłoś** administratorowi danych **natychmiast**, bez zbędnej zwłoki.
5. Administrator zgłasza do organu nadzorczego w ciągu **72 godzin**, jeśli ryzyko
   jest wysokie; informuje osoby, jeśli ryzyko jest wysokie.
6. **Zapisz** incydent: data wykrycia, przyczyna, zakres, działania, wnioski.
7. **Wyciągnij wnioski** — zmiana w kodzie lub procedurze z linkiem do wpisu o incydencie.

Pełna procedura — role i zastępcy, kroki z komendami, źródła detekcji, rejestr
incydentów i rejestr ćwiczeń — jest w [`incydenty.md`](incydenty.md). Ten dokument
nie duplikuje tabeli incydentów; rejestr prowadzimy wyłącznie w
[`incydenty.md` § 5](incydenty.md#5-rejestr-incydentów).

## 11. Powiązane dokumenty

- [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) — decyzja o danych, backupach i retencji
- [ADR-0003](../adr/0003-auth-email-otp.md) — logowanie bez haseł
- [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) — ustalenia implementacyjne PocketBase
- [`model-danych.md`](model-danych.md) — pola, w których te dane faktycznie leżą
- [`operacje.md`](operacje.md) — backup, odtwarzanie, rotacja sekretów
- [`poczta.md`](poczta.md) — decyzja o dostawcy e-mail, SPF/DKIM/DMARC (R-10)
- [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md) — protokół testu czterech skrzynek
- [`incydenty.md`](incydenty.md) — procedura art. 33–34 i rejestr incydentów (R-13)
- [`sekrety.md`](sekrety.md) — inwentarz, kalendarz i rejestr rotacji sekretów (R-14)

## 12. Rejestr zmian i zatwierdzenie

| Wersja | Data | Autor / rola | Zakres zmiany | Zatwierdził |
| --- | --- | --- | --- | --- |
| 1.0 | 2026-10-11 | zespół techniczny | Utworzenie rejestru czynności przetwarzania i analizy ryzyka (ADR-0010 pkt 11) | do zatwierdzenia przez administratora danych |
| 1.1 | 2026-10-25 | zespół techniczny | Z-15: domknięcie rejestru, R-01..R-14 — cele 8–9 `[PLANOWANE]`, pełne kategorie pól, korekta odwołań do zadań, blokada dostawcy poczty, odesłanie do procedury incydentów | do zatwierdzenia przez administratora danych |
| 1.2 | 2026-11-02 | zespół techniczny | ADR-0024: anonimowy feedback i zgłoszenia treści; nowa kategoria danych, retencja 12 mies., brak powiązania z kontem | do zatwierdzenia przez administratora danych |
| 1.3 | 2026-11-02 | zespół techniczny | ADR-0025: ankieta opinii wymaga logowania przy zapisie, rekord nadal bez powiązania z kontem; zgłoszenia pieśni bez zmian | do zatwierdzenia przez administratora danych |
| 1.4 | 2026-12-05 | zespół techniczny | ADR-0064: asystent AI — cel 14 (OpenRouter na wniosek użytkownika, dane tylko w urządzeniu) i wpis w § 9 | do zatwierdzenia przez administratora danych |
| 1.5 | 2026-12-09 | zespół techniczny | ADR-0077: asystent na urządzeniu; lokalizacja w pamięci modułu, bez transferu i zapisu (cel 15); podstawa prawna do potwierdzenia | do zatwierdzenia przez administratora danych |
| 1.6 | 2026-12-11 | zespół techniczny | ADR-0081: cel 14 — historia rozmów asystenta (archiwum do 20 rozmów na tryb w urządzeniu); retencja do usunięcia wpisu, wyłączenia OpenRoutera lub wylogowania | do zatwierdzenia przez administratora danych |
| 1.7 | 2026-12-13 | zespół techniczny | ADR-0080: opcjonalny provider Cloudflare Workers AI (cel 16, `ai_provider_settings`, proxy serwerowe, zgoda ZDR/no-training) i wpis w § 9 | do zatwierdzenia przez administratora danych |

**Zasada:** każda zmiana zakresu danych osobowych albo modelu danych wymaga
aktualizacji tego rejestru w tym samym Pull Requeście (ADR-0010 pkt 11). Wersję
i datę wpisujemy do tabeli powyżej; zatwierdzenie przez administratora danych
jest warunkiem uruchomienia produkcyjnego.
