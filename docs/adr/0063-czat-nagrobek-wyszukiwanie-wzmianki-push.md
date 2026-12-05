# ADR-0063: Czat E2E — usuwanie (nagrobek), wyszukiwanie lokalne, grupy wzmianek i push z zaszyfrowanym podglądem

- **Status:** Zatwierdzony
- **Data:** 2026-12-05
- **Decydenci:** zespół Ordynariat App (agent + właściciel repozytorium)
- **Zmienia:** [ADR-0060](0060-szyfrowanie-e2e-czatu.md) pkt 9 (push) — payload wzmianki może nieść szyfrogram; pozostałe ustalenia ADR-0060 bez zmian.
- **Dotyczy:** issue #364, #350 (niezmienność wiadomości), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md) (wzmianki), [ADR-0012](0012-powiadomienia-push.md) (push), [ADR-0062](0062-szyfrowanie-zalacznikow-czatu.md) (załączniki E2E)

## Kontekst

Po ADR-0060 i ADR-0062 serwer nie zna treści wiadomości ani załączników. Cztery funkcje czatu działały dotąd na jawnej treści albo nie istniały:

- **Usuwanie:** reguły `deleteRule` pozwalają twardo skasować rekord, ale w UI nie ma akcji. Issue #350 wymaga, żeby wiadomości nie znikały bez śladu (spory, nadużycia, łańcuch skrótów).
- **`@wszyscy`:** hook wykrywa `@all`/`@wszyscy` wyrażeniem na `body`, a `body` wiadomości zaszyfrowanej jest pusty — wzmianka grupowa po E2EE nie działa.
- **Wyszukiwanie w pokoju:** brak; serwer nie przeszuka szyfrogramu.
- **Push o wzmiance:** ADR-0060 pkt 9 zabrania treści w payloadzie, więc oznaczona osoba dostaje tylko „Nowa wiadomość”.

Użytkownicy (30–70 lat, telefon, teren bez zasięgu) potrzebują tych funkcji jak w zwykłym komunikatorze, bez cofania E2E.

## Decyzja

Przyjmujemy cztery rozwiązania działające na urządzeniu, a nie na serwerze:

1. **Usuwanie = nagrobek.** Rekord `chat_messages` zostaje; dochodzą pola `deleted_at` (data) i `deleted_by` (relacja `users`). Akcja: endpoint `POST /api/ordynariat/chat/messages/{id}/delete` (hook) — może autor (każdy pokój) albo admin/opiekun pielgrzymki pokoju (poza DM). Hook w jednej transakcji przenosi szyfrogram i IV do kolekcji `chat_message_archive` (wszystkie reguły `null`, czyta tylko superuser — #350), czyści `body`, `ciphertext`, `iv`, usuwa przypięcia wiadomości i zamyka jej ankietę; nazwy plików zostają w rekordzie, ale `onRecordEnrich` ukrywa je przed każdym poza superuserem, a `onFileDownloadRequest` nie wydaje plików nagrobka. Szyfrogram nie może zostać w `chat_messages`, bo po polu da się filtrować (`ciphertext~"ab%"`) i odtworzyć go znak po znaku. Wiadomości systemowych nie usuwa nikt. `deleteRule` = `null` (twarde `DELETE` zabronione dla ról API). Wpis audytu bez treści. Realtime rozsyła `update`; klient pokazuje „Wiadomość usunięta”, czyści treść z cache IndexedDB i z podglądów odpowiedzi.
2. **`@wszyscy` i grupy wzmianek.** Klient wykrywa `@wszyscy`/`@all` w odszyfrowanym tekście i wysyła `all` w `mentions`. Nowa kolekcja `chat_mention_groups` (`room`, `tag` `^[a-z0-9-]{2,24}$`, `members` relacja multi `users`, `created_by`), unikalne `(room, tag)`; tworzy i edytuje admin/opiekun pokoju albo autor grupy, czytają członkowie pokoju. Klient rozwija `@tag` do identyfikatorów członków. Serwer filtruje `mentions` do członków pokoju (plus `all`), limit 50 pozycji.
3. **Wyszukiwanie tylko u klienta.** Indeks w pamięci budowany z odszyfrowanych wiadomości pokoju (cache + dociągane starsze strony), normalizacja `normalizeSearchText` (bez diakrytyków). Wynik przewija do wiadomości i ją podświetla. Indeks nigdy nie trafia na dysk.
4. **Push o wzmiance z zaszyfrowanym podglądem.** Payload Web Push wzmianki niesie `room`, `message`, `key_version`, `iv` i `ciphertext` (tylko gdy cały payload ≤ 3 KB). Service Worker otwiera IndexedDB, rozpakowuje klucz pokoju i pokazuje podgląd ≤ 80 znaków. Brak klucza, za duża wiadomość albo błąd → „Nowa wzmianka w <pokój>”. Cordova (FCM natywnie, bez SW): tekst ogólny. Dostawca push widzi szyfrogram, tak jak serwer.

## Konsekwencje

### Pozytywne
- Usunięta wiadomość znika u wszystkich, a ślad zostaje (#350); nikt poza superuserem nie odczyta jej szyfrogramu przez API.
- `@wszyscy` i grupy wzmianek działają przy E2EE.
- Wyszukiwanie i podgląd push nie wymagają jawnej treści na serwerze ani u dostawcy push.

### Negatywne / koszty
- Wyszukiwanie obejmuje tylko wiadomości odszyfrowane na tym urządzeniu (starsze strony dociągane na żądanie); brak wyszukiwania między pokojami.
- Lista `mentions` i członkowie grup wzmianek są metadanymi jawnymi dla serwera (jak w ADR-0060).
- SW musi mieć dostęp do kluczy w IndexedDB — kod SW rośnie o odszyfrowanie (bez nowych zależności, WebCrypto).

### Neutralne
- Łańcuch skrótów i retencja nagrobków zostają w #350.
- Edycja wiadomości nadal niemożliwa.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Twarde `DELETE` | Sprzeczne z #350; brak śladu w sporach. |
| Kasowanie szyfrogramu przy usunięciu | Superuser traci materiał dowodowy (#350); kopie w backupach i tak zostają. |
| Wyszukiwanie po serwerze (indeks ślepy / tokeny HMAC) | Wyciek częstości słów, złożoność; zysk niewielki przy rozmiarze pokoi. |
| Jawny podgląd w push | Cofa ADR-0060 (dostawca push czytałby treść). |

## Powiązane

- Issue #364, #350
- [ADR-0060](0060-szyfrowanie-e2e-czatu.md), [ADR-0062](0062-szyfrowanie-zalacznikow-czatu.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md), [ADR-0012](0012-powiadomienia-push.md)
