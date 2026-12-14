# ADR-0034: Wiele urządzeń i współbieżna edycja w panelu organizatora

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Decydenci:** właściciel produktu, zespół backendu i panelu organizatora
- **Dotyczy:** `packages/api-client`, `apps/admin`, `apps/web`, `apps/api/hooks`, model danych PocketBase, [ADR-0033](0033-android-audit.md)

## Kontekst

Organizator może zalogować się tym samym kontem na kilku urządzeniach:

- telefon z APK Cordova,
- laptop z panelem `http://localhost:8080/admin/`,
- druga karta tej samej przeglądarki,
- aplikacja pielgrzyma i panel admina na tym samym telefonie (wspólny
  origin `http://localhost` w APK).

PocketBase wydaje **bezstanowy token JWT** (`collectionId`, `id`, `exp`,
`refreshable`, `type`). W kodzie nie ma serwerowej listy sesji ani endpointu
unieważniania tokenów. `SessionStore` trzyma token i użytkownika w
`localStorage` po stronie urządzenia. Wylogowanie czyści tylko lokalny storage.

Z tego wynikają dwa różne pytania, które trzeba rozdzielić:

1. **Czy samo zalogowanie na drugim urządzeniu psuje dane?**
   Nie. Tokeny są niezależne; logowanie na urządzeniu B nie unieważnia tokenu
   urządzenia A. Każde urządzenie ma własny `localStorage` i własny stan
   interfejsu.
2. **Czy dwie aktywne sesje mogą doprowadzić do rozsynchronizowania danych?**
   Tak — nie przez samo logowanie, ale przez brak mechanizmu wykrywania
   konfliktów, brak odświeżania i lokalne cache.

### Co dokładnie może się rozjechać

| Scenariusz | Co widzi urządzenie A | Co widzi urządzenie B | Skutek |
| --- | --- | --- | --- |
| Ten sam uczestnik edytowany na A i B | formularz otwarty na starych danych | formularz otwarty na tych samych danych | Ostatni zapis nadpisuje pierwszy; bez 409 i bez ostrzeżenia |
| A zmienia grupę uczestnika, B ma otwartą listę | nowa grupa po reloadzie | stara grupa w pamięci | B przypisuje uczestnika na podstawie nieaktualnej listy |
| A archiwizuje pielgrzymkę, B ma ją jako aktywną | status „archiwalna” | kontekst nadal wskazuje pielgrzymkę | B edytuje zarchiwizowane dane albo dostaje 404 |
| A publikuje plan, B edytuje dni | nowa wersja planu | stara wersja w formularzu | B nadpisuje publikację lub cofa zmiany |
| A usuwa dokument, B ma otwarty podgląd | 404 | podgląd starego pliku | B zapisuje metadane do nieistniejącego rekordu |
| A zmienia rolę użytkownika na `user`, B ma otwarty panel | serwer odrzuca operacje | UI nadal pokazuje przyciski admina | B widzi 403/401 bez zrozumiałego komunikatu |
| Token wygasa na A, B nadal pracuje | A wylogowany | B ma ważny token | Brak wspólnego stanu; to nie błąd, ale wymaga komunikatu |
| A wylogowuje się, B jest zalogowane | A czyści lokalny storage | B nadal zalogowane | Zgodne z modelem; nie obiecujemy zdalnego wylogowania |
| A ma pielgrzymkę X, B pielgrzymkę Y | kontekst X | kontekst Y | To nie konflikt danych, ale każdy zapis musi jawnie nieść ID pielgrzymki |

### Co już istnieje, a czego brakuje

- `ParticipantRepository.updateAdmin()` przyjmuje `expectedUpdatedAt` i
  porównuje je z aktualnym rekordem **przed** PATCH
  (`packages/api-client/src/repositories.ts:751-771`). To jest częściowa
  optymistyczna blokada, ale:
  - dotyczy tylko uczestników (nie pielgrzymek, grup, treści, dokumentów,
    osób, planu, aktualności, ustawień),
  - nie jest atomowa: między GET a PATCH inne urządzenie może zapisać zmianę,
  - nie ma gwarancji, że każdy ekran admina ją przekazuje.
- Pozostałe repozytoria wysyłają zwykły PATCH bez warunku `updated`.
- Panel admina ładuje listy przy montowaniu widoku i po własnych zapisach;
  nie ma odświeżania na `focus`/`visibilitychange` ani pollingu (poza
  `SystemStatusView`). Zmiana z innego urządzenia nie pojawi się sama.
- Nie ma WebSocket/SSE/CRDT; aplikacja nie jest realtime.
- `adminContext` trzyma aktywną pielgrzymkę w `localStorage`
  (`ordynariat:admin:pilgrimage`) — to stan **per urządzenie**, nie per konto.
  Wybór pielgrzymki nie jest synchronizowany i nie powinien być.
- W APK panel admina i aplikacja pielgrzyma dzielą origin, więc dzielą też
  `localStorage` (`ordynariat:token`, `ordynariat:user`). To osobny problem
  (issue A-05), ale potęguje wrażenie „rozsynchronizowania”: wylogowanie w
  jednym kontekście czyści drugi.

## Decyzja

Przyjmujemy następujący model pracy wielourządzeniowej:

1. **Wiele sesji jest dozwolonych.** Logowanie na telefonie i laptopie nie
   jest błędem. Sesje są niezależne; wylogowanie i wygaśnięcie tokenu dotyczą
   tylko danego urządzenia. Nie obiecujemy „wyloguj wszystkie urządzenia”
   bez osobnej decyzji i mechanizmu serwerowego.
2. **Last-write-wins bez wykrycia konfliktu jest niedopuszczalny dla zapisów
   administracyjnych.** Każda mutacja administracyjna musi nieść wersję
   rekordu, którą klient widział (`expectedUpdatedAt` albo równoważny
   `version`). Jeśli rekord zmienił się w międzyczasie, API zwraca **409**
   i nie zapisuje niczego.
3. **Sprawdzenie konfliktu musi być atomowe.** Obecne GET → compare → PATCH
   jest tylko fallbackiem dla uczestników. Docelowo:
   - klient wysyła `expectedUpdatedAt` (nagłówek lub pole),
   - hook PocketBase `OnRecordUpdateRequest` sprawdza bieżący `updated`
     w tej samej transakcji i przy niezgodności zwraca 409,
   - dopiero po zgodności wykonuje zapis.
   Alternatywa: dodać pole `version` (integer) i inkrementować je w hooku;
   wybór mechanizmu jest częścią implementacji A-15, ale wymaganie „atomowe
   409” jest wiążące.
4. **UI pokazuje konflikt, nie nadpisuje.** Przy 409 formularz nie zamyka się
   automatycznie; użytkownik widzi „Rekord zmienił się na innym urządzeniu”
   z akcją „Odśwież dane” i możliwością ponownego wprowadzenia zmian.
   Nie stosujemy cichego retry z nadpisaniem.
5. **Odświeżanie przy powrocie do aplikacji.** Panel admina odświeża listę i
   otwarty rekord na `focus`, `visibilitychange` (web) i `resume` (Cordova),
   oraz po każdym udanym zapisie unieważnia cache powiązany z rekordem.
   To nie jest realtime; to minimalne ograniczenie okna nieaktualnych danych.
6. **Kontekst pielgrzymki jest per urządzenie i nie jest autoryzacją.**
   Każdy zapis i każde żądanie administracyjne musi jawnie zawierać ID
   pielgrzymki w ścieżce/body/filtrze; lokalny `activeId` służy tylko do UI.
   Serwer zawsze sprawdza dostęp do wskazanej pielgrzymki.
7. **Rola i uprawnienia są autorytatywne po stronie serwera.** Klient nie może
   zakładać, że token z rolą `admin` nadal daje dostęp. Po 401/403 panel
   odświeża profil (`refreshUser`) i pokazuje komunikat; przy zmianie roli
   serwer blokuje operacje nawet przy starym tokenie.
8. **Brak realtime w v1.** Jeżeli produkt będzie wymagał natychmiastowej
   synchronizacji, to osobny ADR (WebSocket/SSE, polling, CRDT); nie
   dokładamy tego do naprawy błędów.

## Konsekwencje

### Pozytywne

- Kończy się ciche nadpisywanie danych osobowych i logistycznych.
- Organizator może pracować na dwóch urządzeniach bez obietnicy „cudownej”
  synchronizacji, ale z jasnym zachowaniem przy konflikcie.
- Wiemy, że problem nie leży w samym OTP/JWT, więc nie zmieniamy
  niepotrzebnie uwierzytelniania.
- Kontekst pielgrzymki przestaje być ukrytym globalnym stanem zależnym od
  urządzenia.

### Negatywne / koszty

- Każda mutacja wymaga dodatkowego pola/nagłówka i obsługi 409 w UI; to
  dotyczy wielu widoków admina.
- Hook PocketBase i testy integracyjne trzeba utrzymywać; obecny
  `expectedUpdatedAt` dla uczestników trzeba either ujednolicić, albo oznaczyć
  jako przejściowy.
- Odświeżanie na fokus/resume zwiększa liczbę żądań i może powodować
  migotanie list; trzeba je ograniczyć (np. tylko gdy minęło > 5 s).
- Brak realtime oznacza, że użytkownik może przez chwilę widzieć stare dane;
  to świadomy kompromis, nie udawana synchronizacja.

### Neutralne

- Sesje pozostają bezstanowe; nie dodajemy tabeli sesji, dopóki produkt nie
  wymaga zdalnego wylogowania.
- Różne konteksty pielgrzymki na dwóch urządzeniach są poprawne, o ile każdy
  zapis niesie własne ID.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić last-write-wins i liczyć na szybkie odświeżanie | W danych uczestników i planie pielgrzymki ciche nadpisanie jest niedopuszczalne; nie da się wykryć po fakcie. |
| Blokować drugą sesję („jedno urządzenie”) | Organizatorzy realnie używają telefonu i laptopa; blokada nie rozwiązuje dwóch kart tej samej przeglądarki. |
| Dodać serwerowe blokady rekordów (locks) | Wymaga czasu życia blokady, obsługi porzuconych sesji i i tak nie chroni przed konfliktem po wygaśnięciu; cięższe niż wersjonowanie. |
| Wprowadzić realtime/CRDT | Znacznie większy zakres; conflict detection + refresh wystarcza dla obecnego produktu. |
| Trzymać „aktywną pielgrzymkę” jako ustawienie konta | Ukrywa błąd: dwa urządzenia mogą mieć różne konteksty; ID musi być w żądaniu, nie w globalnym stanie. |
| Uznać, że problem nie istnieje, bo PocketBase serializuje zapisy | Serializacja na poziomie SQLite nie wykrywa, że klient B nadpisał zmianę klienta A; to nie jest ochrona przed konfliktem aplikacyjnym. |

## Powiązane

- [ADR-0033](0033-android-audit.md) — audyt Android i bramka jakości.
- [ADR-0002](0002-backend-pocketbase.md) — PocketBase i model danych.
- [ADR-0005](0005-pwa-offline-first.md) — offline i cache.
- Issues: [A-05](../backlog/issues/2026-11-06-android-audit/A-05-sesja-web-admin.md),
  [A-15](../backlog/issues/2026-11-06-android-audit/A-15-wielourzadzeniowa-edycja.md).
