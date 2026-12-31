# RODO — uproszczony rejestr czynności przetwarzania (aplikacja eventowa)

> **Realizuje:** [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) i [ADR-0085](../adr/0085-brak-samoobslugowej-edycji-i-usuwania-konta.md) · **Wersja:** 2.0 (2026-12-14)
> Dokument opisuje lekki model przetwarzania dla aplikacji wydarzenia: dane zbierane na czas pielgrzymki są automatycznie usuwane po jej zakończeniu (`pilgrimages.end_date + 14 dni`). Przed sezonem dokument zatwierdza administrator danych (Ordynariat Polowy WP).

## 1. Administrator i kontakt

| Rola | Podmiot |
| --- | --- |
| **Administrator danych** | Ordynariat Polowy Wojska Polskiego |
| **Podmiot obsługujący wydarzenie** | Organizator właściwej pielgrzymki (`admin`) |
| **IOD** | Nie wyznaczono (kontakt w sprawach danych przez adres e-mail organizatora podany w stopce / danych pielgrzymki) |

## 2. Czynności przetwarzania (art. 30 RODO)

| # | Cel | Kategorie osób | Kategorie danych | Podstawa prawna | Odbiorcy | Retencja |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Zapisy i organizacja udziału, opieka medyczna | uczestnicy pielgrzymki | dane kontaktowe i identyfikacyjne (`participants`, `users`: imię, nazwisko, e-mail, telefon, jednostka/grupa, opcjonalny wizerunek) oraz dane o zdrowiu (`health_notes`, kontakt alarmowy) | zgoda (art. 6 ust. 1 lit. a); dla zdrowia wyraźna zgoda (art. 9 ust. 2 lit. a); zgoda na wykorzystanie wizerunku (`consent_image`) wymagana do zapisu | organizator pielgrzymki, opiekun grupy, służby medyczne na trasie | automatyczne usunięcie po pielgrzymce (`end_date + 14 dni`) |
| 2 | Ubezpieczenie uczestników (opcjonalne) | uczestnicy objęci polisą | PESEL, imię, nazwisko, data urodzenia, adres — wyłącznie gdy `pilgrimages.collect_pesel = true` | zgoda / realizacja ubezpieczenia (art. 6 ust. 1 lit. a/b) | ubezpieczyciel wydarzenia | automatyczne usunięcie z bazą po pielgrzymce (`end_date + 14 dni`) |
| 3 | Logowanie kodem OTP i bezpieczeństwo | użytkownicy i personel | e-mail, rola, znacznik logowania, logi dostępu oraz techniczny skrót nadużyć OTP | prawnie uzasadniony interes (art. 6 ust. 1 lit. f) | dostawca poczty e-mail (UE / DPA), host aplikacji | usunięcie konta po pielgrzymce (`end_date + 14 dni`); logi techniczne rotowane po 14 dniach |
| 4 | Czat pielgrzymki i powiadomienia push | zalogowani uczestnicy i personel | wiadomości czatu szyfrowane E2E (`chat_messages`, załączniki) oraz subskrypcje push (`push_subscriptions`) | zgoda / komunikacja organizacyjna (art. 6 ust. 1 lit. a, f) | uczestnicy pokoju (w DM wyłącznie para rozmówców); dostawcy Web Push (metadane transportowe) | automatyczne usunięcie po pielgrzymce (`end_date + 14 dni`) |
| 5 | Transmisja tłumaczenia mszy (ADR-0105, ADR-0110) | celebrans i osoby mówiące do mikrofonu podczas mszy; słuchacze (zalogowani użytkownicy) | głos z mikrofonu przetwarzany na komputerze nadawcy (tryb lokalny) albo wysyłany do dostawcy STT/tłumaczenia/TTS (tryb online, dostawca z umową DPA); u słuchacza tylko identyfikator konta w krótkotrwałym bilecie | prawnie uzasadniony interes organizatora (art. 6 ust. 1 lit. f) — tłumaczenie nabożeństwa dla uczestników | dostawcy usług w trybie online (np. Soniox, Inworld, Cloudflare, Google Cloud `europe-west4`, Gemini API w trybie płatnym z DPA; OpenRouter wraz z dostawcami modeli); host aplikacji (strumień) | brak nagrywania: strumień istnieje tylko na żywo; bilety wygasają po 5 min, tokeny nadawcy po 12 h |

> **Uwaga dotycząca art. 9 RODO:** sama obecność na liście uczestników pielgrzymki religijnej może pośrednio wskazywać na wyznanie. Dlatego system nie buduje wieloletnich baz i usuwa dane uczestników, konta oraz kopie zapasowe po zakończeniu wydarzenia.

## 3. Jednolita retencja i czyszczenie po pielgrzymce

- Docelowy model działania jest jednorazowy/sezonowy: **14 dni po `pilgrimages.end_date`** wygasają i są czyszczone dane uczestników (w tym PESEL i zdrowie), konta pielgrzymów, treści czatu, załączniki, subskrypcje push oraz logi operacyjne i kopie zapasowe z bazy wydarzenia.
- Czystkę wykonuje codzienny cron `retention.pb.js` bez karencji i bez raportu; kopie zapasowe `retention.sh` żyją 14 dni, a logi dostępu i kolejka e-maili rotują po 14 dniach ([ADR-0085](../adr/0085-brak-samoobslugowej-edycji-i-usuwania-konta.md), [`operacje.md` § 3.5](operacje.md)).
- Organizator może przesunąć czystkę jednej pielgrzymki (np. szkoda ubezpieczeniowa) polem `retention_months` (miesiące, maks. 12; domyślnie 0).
- Dane lokalne na urządzeniu (cache czatu, migawka kontaktów/dokumentów) czyszczą się automatycznie przy wylogowaniu lub zamknięciu sesji.

## 4. Realizacja praw osób (brak samoobsługowej edycji i usuwania)

Zgodnie z [ADR-0085](../adr/0085-brak-samoobslugowej-edycji-i-usuwania-konta.md):
- aplikacja pielgrzyma prezentuje dane konta wyłącznie do odczytu (bez samoobsługowej edycji profilu, eksportu JSON i samoobsługowego usuwania konta w UI),
- **sprostowanie danych (art. 16)** oraz **wcześniejsze usunięcie konta i danych (art. 17)** realizuje **wyłącznie administrator / organizator** w panelu (`POST /api/ordynariat/delete-participant` lub edycja rekordu w panelu) na kontakt podany przy pielgrzymce,
- twarde usunięcie uczestnika (`POST /api/ordynariat/delete-participant`) działa w jednej transakcji: wiadomości czatu autora zostają jako nagrobki z szyfrogramem w archiwum (ADR-0063), jego ankiety, głosy, reakcje i przypięcia są usuwane, następnie dane konta i konto `users`; błąd wycofuje całość (żaden stan częściowy),
- na starcie formularza zapisu użytkownik nie dostaje domyślnie zaznaczonych zgód, a treść klauzuli informacyjnej wskazuje `pilgrimages.privacy_policy_url`,
- system nie prowadzi rejestru wniosków, kodów potwierdzenia usunięcia ani raportów retencji; dowodem zgody są `participants.consent_at` i `consent_version`, bez skrótu adresu IP ([ADR-0092](../adr/0092-usuniecie-kolekcji-rodo.md)),
- panel organizatora nie ma osobnego rejestru zgód: przy uczestniku widnieje tylko data przyjęcia zgód (albo brak), a zgody na zdrowie i wizerunek pozostają egzekwowane przy zapisie; samoobsługowy endpoint wycofania zgody usunięto ([ADR-0101](../adr/0101-usuniecie-rejestru-zgod.md)).

## 5. Środki techniczne i incydenty

- **Transport i dostęp:** wymuszony HTTPS (Caddy), reguły dostępu per kolekcja i izolacja pielgrzymek w PocketBase, brak haseł (jednorazowe kody OTP), unieważnianie wszystkich sesji (`POST /api/ordynariat/auth/logout-all`), maskowanie e-maili w logach i brak kodów OTP w logach.
- **Kopie zapasowe:** szyfrowanie nośnika i kopii, krótka retencja po wydarzeniu oraz **pojedynczy test odtworzenia przed startem zapisów** sezonu.
- **Incydenty (72 h):** po wykryciu naruszenia zespół unieważnia ujawniony sekret u dostawcy, **zabezpiecza dowody** (logi), a dopiero potem rotuje tokeny/klucze na serwerze, informuje administratora danych i wspiera zgłoszenie do organu nadzorczego w ciągu 72 godzin (procedura szczegółowa: [`incydenty.md`](incydenty.md)).

## 6. Transfer danych poza EOG

- **Dostawca poczty e-mail** (wysyłka kodów OTP i potwierdzeń): musi przetwarzać dane w EOG lub w oparciu o ważne standardowe klauzule umowne (SCC) oraz zawartą umowę powierzenia (DPA) przed startem produkcji — szczegóły w [`poczta.md`](poczta.md).
- **Cloudflare Workers AI** (opcjonalne tłumaczenie tekstu w aplikacji nadawcy, [ADR-0110](../adr/0110-providerzy-google-cloud-i-gemini-api.md)): przetwarzanie odbywa się przez sieć brzegową dostawcy spoza EOG i wymaga potwierdzonego DPA / SCC przed włączeniem produkcyjnym.
- **Google Cloud Speech-to-Text / Text-to-Speech i Gemini API** (opcjonalny tryb online nadawcy, [ADR-0110](../adr/0110-providerzy-google-cloud-i-gemini-api.md)): STT kierowany do regionu UE (`europe-west4`), natomiast TTS i Gemini API podlegają transferowi/DPA Google — produkcyjnie wymagany jest tryb płatny z aktywnym billingiem i DPA/SCC (Gemini Free Tier wyłącznie do testów lokalnych bez głosu osób postronnych).
- **OpenRouter i dostawcy modeli** (opcjonalny tryb online nadawcy, [ADR-0164](../adr/0164-modele-i-reguly-toru-openrouter.md)): głos i tekst mszy trafiają przez OpenRouter do Cohere, OpenAI i Microsoft Azure, a przy awarii do Google i dostawców modelu DeepSeek. Każde żądanie wymaga dostawcy, który nie przechowuje danych i nie uczy na nich modeli (`zdr`, `data_collection: deny`). Umów powierzenia (DPA) z tymi firmami jeszcze nie sprawdzono; trzeba to zrobić, zanim tryb wejdzie do wydania ([ADR-0139](../adr/0139-tor-trzech-modeli-przez-openrouter.md)).
- **Web Push dostawców przeglądarek:** przekazaniu podlegają wyłącznie techniczne metadane dostarczenia; treść powiadomień czatu jest szyfrowana end-to-end ([ADR-0063](../adr/0063-czat-nagrobek-wyszukiwanie-wzmianki-push.md)).
