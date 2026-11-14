# ADR-0049: Panel komunikacji organizatora oraz rozszerzenia czatu pielgrzymów (DM RODO, wzmianki, przypięcia, wyciszenie, panel grupy)

- **Status:** Zatwierdzony
- **Data:** 2026-11-12
- **Decydenci:** właściciel produktu i zespół techniczny (rozszerzenie [ADR-0048](0048-czat-pielgrzymki.md) o panel organizatora i funkcje komunikacyjne użyteczne w terenie, z jawnym wykluczeniem profili, zdjęć/awatarów, urodzin i adresów domowych)
- **Dotyczy:** `apps/api/migrations/1751006300_chat_v2_extensions.js`, `apps/api/hooks/chatDirectory.pb.js`, `apps/api/hooks/chatPins.pb.js`, `apps/api/hooks/chatRoomPrefs.pb.js`, `apps/api/hooks/chatMessages.pb.js`, `apps/api/hooks/gdpr.pb.js`, `packages/shared`, `packages/api-client`, `packages/ui`, `apps/web`, `apps/admin`
- **Realizuje:** [ADR-0002](0002-backend-pocketbase.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0014](0014-kontrakt-warstwy-danych.md), [ADR-0015](0015-quasar-zamiast-vuetify.md), [ADR-0026](0026-przydzial-kont-do-pielgrzymki.md), [ADR-0042](0042-rola-opiekuna-grupy.md), [ADR-0048](0048-czat-pielgrzymki.md)

## Kontekst

W [ADR-0048](0048-czat-pielgrzymki.md) wdrożyliśmy pierwszy etap czatu pielgrzymów (`apps/web`) w stylu komunikatora (pokoje pielgrzymki i grup, wiadomości, załączniki, reakcje, ankiety, zakładki Multimedia/Pliki/Linki). Po weryfikacji w praktyce pojawiły się dwie pilne potrzeby:

1. **Panel komunikacji dla organizatora w `apps/admin`:** organizator (`admin` / `superadmin`) musi mieć identyczny interfejs komunikatora co pielgrzym, osadzony w kontekście aktualnie wybranej pielgrzymki, z automatyczną widocznością wszystkich pokojów grupowych tej pielgrzymki (bez ręcznego dołączania do każdej nowo utworzonej grupy). Opiekun (`opiekun`) zachowuje zawężony zasięg z [ADR-0042](0042-rola-opiekuna-grupy.md) (pokój pielgrzymki + własna `guardian_group` + własne rozmowy 1-na-1).
2. **Funkcje ułatwiające komunikację pielgrzymów w trasie:** możliwość napisania 1-na-1 do współpielgrzyma lub personelu bez budowania kont społecznościowych, profili, zdjęć/awatarów czy ujawniania numerów telefonów/adresów domowych; filtrowanie po wzmiankach i odpowiedziach (`@all`, `@Imię`, cytowanie `reply_to`); trwałe przypinanie wiadomości, ogłoszeń i przypomnień z czasem wygaśnięcia; udostępnianie historii czatu osobom dołączającym; wydzielony panel szczegółów grupy/pokoju z wyciszaniem powiadomień push, wskaźnikiem statusu oraz szybkim połączeniem telefonicznym GSM (`tel:`) na oficjalne numery służbowe (`groups.leader_phone`, `pilgrimages.contact_phone`) na wypadek braku internetu w terenie. Dodatkowo w dolnej nawigacji aplikacji pielgrzyma Modlitewnik ma znajdować się bezpośrednio obok Śpiewnika.

Ograniczenia nienaruszalne:
- Zgodność z RODO ([ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md)): zero publicznych profili użytkowników, zero zdjęć/awatarów, zero ujawniania e-maila ani prywatnego telefonu uczestnika w katalogu DM, pełna izolacja prywatnych rozmów 1-na-1 (nawet administrator nie podgląda cudzych DM).
- Brak importów między `apps/admin` a `apps/web` — współdzielone komponenty UI trafiają wyłącznie do `@ordynariat/ui`.
- PocketBase 0.40.5 JSVM bez nowych serwerów ani płatnych SDK.

## Decyzja

**Przyjmujemy rozszerzenie architektury czatu v2 o izolowane pokoje 1-na-1 (`direct`), kolekcje `chat_pins` i `chat_room_prefs`, bezpieczny katalog RODO w hooku PocketBase oraz wspólną warstwę UI w `@ordynariat/ui` wykorzystywaną przez `apps/web` i `apps/admin`.**

1. **Pokój 1-na-1 (`room_type = "direct"`):** rozszerzamy `chat_rooms` o pola `room_type` (`"pilgrimage" | "group" | "direct"`), `dm_participants` (`RelationField` -> `users`, `maxSelect: 2`), `dm_pair_key` (deterministyczny klucz posortowanej pary w obrębie pielgrzymki), `dm_labels` (migawka JSON mapująca `userId -> "Imię N."` bez e-maila/telefonu) oraz `description`. Reguły dostępu na `chat_rooms`, `chat_messages`, `chat_reactions`, `chat_polls`, `chat_poll_votes` i `chat_pins` jawnie rozdzielają gałąź `room_type != "direct"` (gdzie `admin`/`superadmin` widzi całą wybraną pielgrzymkę łącznie z automatycznie powstającymi pokojami grupowymi) od gałęzi `room_type = "direct"`, w której odczyt i zapis ma **wyłącznie** użytkownik należący do `dm_participants` (brak dostępu dla innych uczestników, opiekunów, admina i superadmina).
2. **Bezpieczny katalog RODO i tworzenie DM w hooku:** ponieważ zwykły uczestnik nie ma prawa odpytywać kolekcji `participants` ani `users` (`PEN-01`), dodajemy dedykowane endpointy PocketBase w `apps/api/hooks/chatDirectory.pb.js`:
   - `GET /api/ordynariat/chat/directory?pilgrimage=<id>` — po sprawdzeniu członkostwa zwraca minimalną listę adresatów w danej pielgrzymce: `userId`, `displayName` (format `"Imię N."`), `roleLabel`, `groupId`, `groupName` oraz oficjalny `contactPhone` wyłącznie z pól służbowych (`groups.leader_phone`, `pilgrimages.contact_phone`), nigdy prywatny telefon ani e-mail uczestnika;
   - `POST /api/ordynariat/chat/direct` — idempotentnie wyszukuje lub tworzy pokój `direct` w danej pielgrzymce po `dm_pair_key`;
   - `POST /api/ordynariat/chat/rooms/:id/share-history` — pozwala organizatorowi/opiekunowi grupy wysłać wpis systemowy z ostatnimi wiadomościami dla dołączającego członka.
3. **Przypięcia, ogłoszenia i przypomnienia (`chat_pins`):** osobna kolekcja powiązana z `room`, z typami `kind` (`"pin" | "announcement" | "reminder"`), opcjonalnym powiązaniem z wiadomością (`message`) lub punktem trasy (`map_point` z istniejącej kolekcji `map_points` zamiast adresu domowego), autorem i terminem wygaśnięcia `expires_at` (`24h`, `7 dni`, `30 dni` lub puste = bezterminowo). Czyszczenie wygasłych wpisów uruchamia zadanie retencji.
4. **Wyciszenie powiadomień (`chat_room_prefs`):** kolekcja preferencji per użytkownik i pokój (`room`, `user`, `muted`, `last_shared_at`) z regułami wyłącznie dla właściciela rekordu (`user = @request.auth.id`). Hook wysyłki wiadomości pomija użytkowników z `muted = true` podczas kolejkowania do `chat_push_outbox`, a wyjątek dotyczy powiadomień o bezpośredniej odpowiedzi lub wzmiance, jeśli użytkownik nie wyciszył pokoju.
5. **Odpowiedzi i wzmianki na `chat_messages`:** dodajemy pola `room_type`, `dm_participants` (kopiowane przez hook dla reguł 1-poziomowych bez wieloskokowego `.some()`), `reply_to`, `reply_preview`, `reply_author_name`, `mentions` (JSON lista ID użytkowników lub `"all"`), `system_kind` oraz `system_meta`, plus dopuszczalny typ wiadomości `"system"`.
6. **Współdzielony interfejs w `@ordynariat/ui` i panel w `apps/admin`:** przenosimy uniwersalne komponenty czatu (`ChatListPanel`, `ChatRoomPanel`, `ChatPollCard`, `ChatPinBanner`, `ChatRoomInfoDialog`, `ChatNewDirectDialog`, `ChatAnnouncementDialog`) do `packages/ui`, utrzymując identyczny wygląd i ergonomię na telefonie (`web`) i w panelu organizatora (`admin` pod trasami `/komunikacja` i `/komunikacja/:roomId`, w obrębie aktywnej pielgrzymki `adminContext`).
7. **Nawigacja aplikacji pielgrzyma:** porządkujemy dolny pasek `BottomNav.vue` tak, aby `Modlitewnik` sąsiadował bezpośrednio ze `Śpiewnikiem` i pokrywał się z kolejnością szuflady `NavDrawer.vue` (`Plan` → `Modlitwy` → `Śpiewnik` → `Mapa` → `Czat`).

## Konsekwencje

### Pozytywne
- Organizator i pielgrzym korzystają z jednego zestawu komponentów `@ordynariat/ui`, eliminując duplikację logiki między `apps/web` i `apps/admin`.
- Rozmowy 1-na-1 spełniają zasadę minimalizacji danych RODO (tylko `Imię N.`, brak zdjęć/profili, brak dostępu osób trzecich włącznie z administratorami).
- Przypięcia i przypomnienia z wygasaniem porządkują komunikaty logistyczne na trasie bez zaśmiecania historii.
- Szybkie połączenie `tel:` działa na sieci komórkowej bez pakietu danych w miejscach słabego zasięgu.

### Negatywne / koszty
- Wzrost liczby kolekcji (z 6 do 8 kolekcji czatu) i reguł wymagających testów pozytywnych oraz negatywnych, zwłaszcza izolacji `direct` i wycieków RODO w katalogu.
- Konieczność aktualizacji hooka RODO (`gdpr.pb.js`) o eksport i kaskadowe usuwanie `chat_pins`, `chat_room_prefs` i prywatnych pokojów `direct`.
- Dodatkowa synchronizacja ikon `mdi-*` używanych przez komponenty `@ordynariat/ui` w rejestrze `apps/web/src/icon-set.ts`.

### Neutralne
- Dotychczasowe pokoje pielgrzymkowe i grupowe otrzymują domyślnie `room_type = "pilgrimage"` lub `"group"` w migracji `1751006300`, z zachowaniem wstecznej zgodności danych.
- Opcja „Dodaj przypomnienie do lokalnego kalendarza” bazuje na istniejącym eksportowaniu `.ics` bez nowych zależności.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Publiczna lista `participants` / `users` w PocketBase dla katalogu DM | Naruszyłaby `PEN-01` i ujawniłaby e-maile, telefony lub numery PESEL współuczestników |
| Podgląd rozmów 1-na-1 przez administratora | Sprzeczne z oczekiwaniami prywatności rozmów prywatnych; organizator ma od tego kanały grupowe i pielgrzymkowe |
| Skopiowanie komponentów czatu z `apps/web` do `apps/admin` | Naruszenie zakazu duplikacji i granic monorepo z `AGENTS.md § 6`; dwie kopie szybko się rozjeżdżają |
| Dodanie profili społecznościowych ze zdjęciami, datą urodzin i adresem domowym | Odrzucone przez właściciela produktu — zbędny koszt utrzymania i nadmiarowe przetwarzanie danych w świetle RODO |

## Powiązane

- Poprzedni ADR: [0048-czat-pielgrzymki](0048-czat-pielgrzymki.md)
- Dokumentacja: [model-danych.md](../architecture/model-danych.md), [reguly-dostepu.md](../architecture/reguly-dostepu.md), [api.md](../architecture/api.md), [rodo.md](../architecture/rodo.md)
- Specyfikacja i backlog: [2026-11-12-komunikacja-admin-i-funkcje-design.md](../superpowers/specs/2026-11-12-komunikacja-admin-i-funkcje-design.md), [E11-komunikacja-admin-czat.md](../backlog/epiki/E11-komunikacja-admin-czat.md), [Z-21.md](../backlog/zadania/Z-21.md)
