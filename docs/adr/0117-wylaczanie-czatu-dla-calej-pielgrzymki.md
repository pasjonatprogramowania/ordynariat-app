# ADR-0117: Wyłączanie czatu dla całej pielgrzymki

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** agent na zlecenie właściciela, do akceptacji właściciela w PR
- **Dotyczy:** #689, [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0063](0063-czat-nagrobek-wyszukiwanie-wzmianki-push.md), [ADR-0093](0093-flagi-funkcji-per-grupa.md), [ADR-0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md)

## Kontekst

Czat da się dziś wyłączyć tylko dla pojedynczej grupy (ADR-0093). Organizator, który nie chce czatu
na całej pielgrzymce, musi pamiętać o każdej grupie, także dodanej później. Uczestnik bez grupy
zawsze widzi czat. Flaga grupy nie zatrzymuje też kolejki powiadomień: `chat_push_outbox` dostaje
wpisy dla osób, które nie mogą otworzyć czatu.

Wymagania z #689: przełącznik przy tworzeniu i w edycji pielgrzymki, brak błędów u pielgrzyma,
opiekuna i admina, brak zbędnych powiadomień, brak utraty historii.

## Decyzja

Przyjmujemy pole `pilgrimages.chat_disabled` (bool). `false` lub brak wartości oznacza czat włączony,
więc istniejące pielgrzymki działają bez zmian, a migracja nie zmienia danych.

1. **Złożenie z flagą grupy.** Czat jest wyłączony, gdy wyłączono go dla pielgrzymki **lub** dla grupy.
   Flaga grupy zostaje w bazie i wraca do działania po ponownym włączeniu czatu pielgrzymki.
2. **Pielgrzym i opiekun (API).** `disabledFeaturesFor` w `apps/api/hooks/lib/groupFeatures.js` dodaje
   `chat`, gdy pielgrzymka użytkownika ma `chat_disabled`. Pielgrzymka pielgrzyma: `assigned_pilgrimage`;
   opiekuna: pielgrzymka jego grupy, a bez grupy `assigned_pilgrimage`. Wszystkie punkty kontroli
   z ADR-0095 (kolekcje, trasy, realtime, pliki, `expand`) działają bez dalszych zmian.
   Osoba zapisana do dwóch pielgrzymek może nadal czytać przez API pokoje i wiadomości tej
   wyłączonej, do której należy - to jej własna historia; tworzenie jest zablokowane,
   a aplikacja pokazuje tylko aktywną pielgrzymkę.
3. **Admin i superadmin (API).** Odczyt bez zmian, żeby panel nie dostawał błędów, a historia była
   dostępna przy obsłudze zgłoszeń. Tworzenie treści czatu (pokój, wiadomość, ankieta, przypięcie,
   sprawdzenie obecności) w pielgrzymce z wyłączonym czatem kończy się `403` dla każdej roli.
   Usuwanie treści zostaje dozwolone (RODO, moderacja).
   Pokoje zakładane automatycznie przy zapisie pielgrzymki lub grupy (`chatRooms.pb.js`) powstają dalej,
   żeby po ponownym włączeniu żadna grupa nie została bez pokoju. Komunikat odmowy mówi o pielgrzymce, nie o grupie.
4. **Powiadomienia.** Zapis do `chat_push_outbox` jest pomijany, gdy pielgrzymka pokoju ma wyłączony czat,
   a wpis odbiorcy jest pomijany, gdy czat jest wyłączony dla niego według pkt 1–2: przez grupę **lub** przez
   jego własną pielgrzymkę. Osoba zapisana do dwóch pielgrzymek nie dostaje więc powiadomienia, którego nie otworzy. Zmiana `chat_disabled` na `true` usuwa
   niewysłane wpisy pokoi tej pielgrzymki. `push-worker` pozostaje bez zmian. `push_outbox` (plan, aktualności)
   nie jest objęty.
5. **Aplikacja pielgrzyma.** `groupFeatures.disabled` jest sumą flag grupy i flagi pielgrzymki. Istniejące
   ukrywanie zakładek i strażnik tras korzystają z tej listy; realtime czatu jest zatrzymywany, a licznik
   zerowany. Ostatni znany stan działa offline.
   Wiadomość z kolejki offline, którą serwer odrzuci z powodu wyłączonego czatu, jest z niej usuwana z jednym
   spokojnym komunikatem zamiast czerwonego błędu. Wpisy jeszcze niewysłane zostają: decyduje odpowiedź serwera,
   a nie flaga zapisana w telefonie.
6. **Panel.** Formularz pielgrzymki ma przełącznik „Czat pielgrzymki” (domyślnie włączony). Przy wyłączonym
   czacie znika pozycja menu i „Ogłoś na czacie”, a wejście z linku pokazuje informację zamiast błędu.
7. **Brak kasowania.** Wyłączenie nie usuwa pokoi, wiadomości ani kluczy E2EE.

## Konsekwencje

### Pozytywne

- Jeden przełącznik dla całej pielgrzymki, także dla osób bez grupy i grup dodanych później.
- Brak powiadomień prowadzących do niedostępnego ekranu.
- Istniejące punkty kontroli i strażnik tras bez duplikacji.

### Negatywne / koszty

- Dodatkowy odczyt rekordu pielgrzymki przy sprawdzaniu funkcji `chat`.
- Powiadomienie pobrane przez `push-worker` tuż przed wyłączeniem może jeszcze dojść.

### Neutralne

- Błąd odczytu pielgrzymki oznacza czat włączony, jak w ADR-0093 (brak danych = funkcja włączona).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zapis flagi `chat` we wszystkich grupach | Pomija osoby bez grupy i nowe grupy; ponowne włączenie nadpisałoby ustawienia grup. |
| Pole `disabled_features` na `pilgrimages` | Szersze niż potrzeba; pozostałych funkcji nikt nie chce wyłączać dla całej pielgrzymki. |
| Pole `chat_enabled` | Bool w PocketBase ma wartość domyślną `false`, więc wymagałoby uzupełnienia istniejących danych. |
| Filtrowanie w `push-worker` | Wpisy i tak powstawałyby w bazie, a po włączeniu czatu wysłałyby się stare powiadomienia. |

## Powiązane

- Issues: #689
- Dokumentacja: `docs/architecture/model-danych.md`
