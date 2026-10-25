# RODO — rejestr czynności przetwarzania i analiza ryzyka

> **Dokument obowiązkowy.** Realizuje [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).
> Aktualizowany **w tym samym Pull Requeście**, który zmienia model danych
> albo zakres zbieranych informacji. Jeśli dodajesz pole z danymi osobowymi,
> dopisujesz je tutaj — bez wyjątków.

> **Zastrzeżenie:** ten dokument jest technicznym rejestrem czynności przetwarzania
> prowadzonym przez zespół techniczny. **Nie zastępuje** oceny prawnej ani konsultacji
> z administratorem danych. Przed uruchomieniem produkcyjnym wymaga zatwierdzenia
> przez administratora danych (Ordynariat Polowy WP).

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
| 1 | Organizacja zapisu na pielgrzymkę | pielgrzymi | imię, nazwisko, e-mail, telefon, data urodzenia, adres, rozmiar koszulki | zgoda (art. 6 ust. 1 lit. a) | organizator pielgrzymki | 12 mies. od zakończenia pielgrzymki |
| 2 | Opieka i bezpieczeństwo uczestników | pielgrzymi | informacje o ograniczeniach zdrowotnych, kontakt do osoby bliskiej | **wyraźna zgoda (art. 9 ust. 2 lit. a)** | organizator, służby medyczne na trasie | 12 mies. od zakończenia pielgrzymki |
| 3 | Ubezpieczenie uczestników (jeśli wymagane) | pielgrzymi objęci ubezpieczeniem | PESEL, dane do polisy | zgoda / obowiązek umowny | ubezpieczyciel | 12 mies. od zakończenia pielgrzymki |
| 4 | Uwierzytelnianie i bezpieczeństwo konta | wszyscy użytkownicy | e-mail, adres IP (skrót), znaczniki logowania | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) | — | 12 mies. (logi) |
| 5 | Komunikacja organizacyjna | pielgrzymi, którzy wyrazili zgodę | e-mail, imię | zgoda (art. 6 ust. 1 lit. a) | — | do wycofania zgody |
| 6 | Dokumentacja wizerunkowa (jeśli dotyczy) | uczestnicy, którzy wyrazili zgodę | wizerunek | zgoda (art. 6 ust. 1 lit. a) | — | 12 mies. od zakończenia |
| 7 | Audyt dostępu do danych osobowych | organizatorzy | identyfikator, data i zakres dostępu | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) | — | 12 mies. |
| 8 | Powiadomienia o zmianie planu pielgrzymki ([ADR-0012](../adr/0012-powiadomienia-push.md)) | pielgrzymi, którzy wyrazili zgodę | identyfikator subskrypcji (`endpoint`), klucze kryptograficzne (`p256dh`, `auth`), `user_agent`, wersja i znacznik czasu zgody (`consent_version`, `consent_at`) | **[PLANOWANE]** — projektowana zgoda (art. 6 ust. 1 lit. a), do zatwierdzenia przez administratora danych; do czasu zatwierdzenia funkcja pozostaje wyłączona | usługi powiadomień dostawców przeglądarek (wyłącznie metadane: IP, endpoint, czas; treść szyfrowana end-to-end) | do wycofania zgody, maks. 12 mies. od `pilgrimages.end_date` |

## 3. Minimalizacja — czego NIE zbieramy

| Nie zbieramy | Dlaczego |
| --- | --- |
| PESEL domyślnie dla wszystkich | niepotrzebny do organizacji pielgrzymki; pole istnieje, ale włączane per pielgrzymka (`pilgrimages.collect_pesel`) |
| Numeru dowodu osobistego | brak celu przetwarzania |
| Danych o wyznaniu | **szczególna kategoria** — w kontekście pielgrzymki religijnej jest to dana wrażliwa; system jej nie przechowuje jawnie |
| Pełnego adresu IP w logach | wystarczy skrót do celów bezpieczeństwa |
| Danych biometrycznych, wizerunku bez zgody | brak podstawy prawnej |
| Danych osób trzecich poza kontaktem alarmowym | kontakt alarmowy jest wskazywany przez samego uczestnika |

## 4. Zgody — sposób realizacji technicznej

| Zgoda | Pole w bazie | Wymagana? | Kiedy zbierana |
| --- | --- | --- | --- |
| Przetwarzanie danych w celu zapisu | `participants.consent_processing` | **tak** | formularz zapisu |
| Dane o zdrowiu (art. 9) | `participants.consent_health` | tak, **jeśli** wypełniono `health_notes` | osobny, niezaznaczony domyślnie checkbox |
| Wizerunek | `participants.consent_image` | nie | formularz zapisu |
| Komunikacja informacyjna | `users.consent_marketing` | nie | rejestracja / konto |
| Powiadomienia o zmianie planu ([ADR-0012](../adr/0012-powiadomienia-push.md)) | `push_subscriptions.consent_version` i `push_subscriptions.consent_at` | nie | przełącznik w ustawieniach (wyłącznie po geście użytkownika); checkbox nigdy domyślnie zaznaczony; wycofanie z poziomu konta (usunięcie subskrypcji), bez kontaktu z organizatorem |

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
| Subskrypcje push (`push_subscriptions`) | do wycofania zgody; maks. 12 mies. od `pilgrimages.end_date` (zgodnie z `pilgrimages.retention_months`) | zadanie cykliczne + kasowanie przy wyłączeniu powiadomień; subskrypcje martwe (`404`/`410` od dostawcy) kasowane natychmiast przez workera |
| Kolejka powiadomień (`push_outbox`, bez danych osobowych) | 30 dni po `sent_at`; wiersze niewysłane kasowane przy archiwizacji pielgrzymki | zadanie cykliczne workera |
| Backupy | 7 dni / 4 tyg. / 12 mies. | rotacja w `backup.sh` |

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

**Termin:** wniosek realizowany bez zbędnej zwłoki, nie później niż **30 dni**.
Brak odpowiedzi w tym terminie jest błędem procesu i wymaga eskalacji do administratora danych.

## 7. Bezpieczeństwo przetwarzania (art. 32)

| Środek | Realizacja | Status |
| --- | --- | --- |
| Szyfrowanie w tranzycie | HTTPS wymuszony, HSTS, Caddy | do zrobienia: `D-04` |
| Szyfrowanie w spoczynku | szyfrowanie wolumenu dysku + szyfrowane backupy | do zrobienia: `D-16` |
| Kontrola dostępu | reguły PocketBase per rekord + rola `admin` | do zrobienia: `B-04` |
| Rozdzielenie danych między pielgrzymkami | pole `pilgrimage` + testy negatywne | do zrobienia: `B-04`, `T-05` |
| Minimalizacja uprawnień | organizator nie ma konta superusera | [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| Rejestrowanie dostępu | kolekcja `access_logs` | do zrobienia: `B-11` |
| Maskowanie danych w logach | e-maile jako `j***@example.com`, brak kodów OTP w logach | do zrobienia: `R-04` |
| Kopie zapasowe | dwuwariantowy backup, retencja, test odtworzenia kwartalnie | do zrobienia: `D-15`–`D-17` |
| Bezpieczeństwo aplikacji | CSP, brak `v-html`, escapowanie popupów mapy | do zrobienia: `R-05` |
| Ochrona przed nadużyciem OTP | limity per e-mail i per IP | do zrobienia: `A-04` |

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
| Przechwycenie subskrypcji push (kradzież urządzenia) → powiadomienie o zmianie planu trafia do niewłaściciela ([ADR-0012](../adr/0012-powiadomienia-push.md)) | niskie | średnie | wycofanie zgody jednym przełącznikiem, brak danych osobowych w treści powiadomienia, kasowanie subskrypcji po `404`/`410` |

## 9. Transfer danych poza EOG

**Zakazany.** Wymagania dla dostawcy wysyłki e-mail:

1. Przetwarzanie danych w UE **albo** ważne standardowe klauzule umowne (SCC),
2. umowa powierzenia przetwarzania podpisana przed uruchomieniem produkcji,
3. brak wykorzystywania danych do trenowania modeli,
4. region serwerów możliwy do wskazania w konfiguracji.

Wybór dostawcy i jego uzasadnienie odnotowujemy tutaj **przed** wdrożeniem produkcji
(zadanie `R-10`). Na dziś: **nie wybrano dostawcy** — to blokada uruchomienia produkcji.

| Dostawca | Region UE | Umowa powierzenia | Decyzja |
| --- | --- | --- | --- |
| — | — | — | do uzupełnienia w zadaniu `R-10` |
| Usługi Web Push dostawców przeglądarek (Google/Firefox, Mozilla, Apple) — wyłącznie metadane (IP, endpoint, czas wysyłki); treść szyfrowana end-to-end ([ADR-0012](../adr/0012-powiadomienia-push.md)) | nie (Google/Apple) | nie dotyczy (przepływ ograniczony do metadanych, treść szyfrowana) | dopuszczone w zakresie metadanych, wymaga zatwierdzenia administratora danych; bez zatwierdzenia powiadomienia nie są włączane na produkcji |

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

Rejestr incydentów (uzupełniany na bieżąco):

| Data | Opis | Zakres | Działania | Zgłoszono |
| --- | --- | --- | --- | --- |
| — | brak incydentów | — | — | — |

## 11. Powiązane dokumenty

- [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) — decyzja o danych, backupach i retencji
- [ADR-0003](../adr/0003-auth-email-otp.md) — logowanie bez haseł
- [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) — ustalenia implementacyjne PocketBase
- [`model-danych.md`](model-danych.md) — pola, w których te dane faktycznie leżą
- [`operacje.md`](operacje.md) — backup, odtwarzanie, rotacja sekretów
