# Specyfikacja projektu: Panel komunikacji organizatora oraz rozszerzenia czatu pielgrzymów (v2)

> **Data:** 2026-11-12
> **Status:** Zatwierdzony do realizacji (powiązany ADR: [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md))
> **Zakres:** `apps/api`, `packages/shared`, `packages/api-client`, `packages/ui`, `apps/web`, `apps/admin`, testy jednostkowe, integracyjne i E2E

## 1. Cel i wymagania użytkownika

Rozszerzamy istniejący czat ([ADR-0048](../../adr/0048-czat-pielgrzymki.md)) o dwa równorzędne filary oraz porządkujemy nawigację:

1. **Panel komunikacji w `apps/admin`:**
   - Identyczny wizualnie i funkcjonalnie interfejs jak w `apps/web` (współdzielone komponenty z `@ordynariat/ui`, zero importów między `apps/admin` a `apps/web`).
   - Działa zawsze w kontekście aktywnie wybranej pielgrzymki (`adminContext.activeId`).
   - Użytkownik z rolą `admin` lub `is_superadmin = true` widzi automatycznie pokój ogólny pielgrzymki oraz **wszystkie** pokoje grupowe tej pielgrzymki (w tym nowo utworzone grupy na żywo przez SSE), bez ręcznego dopisywania się.
   - Użytkownik z rolą `opiekun` zachowuje ograniczenie z [ADR-0042](../../adr/0042-rola-opiekuna-grupy.md): widzi wyłącznie pokój pielgrzymki, pokój własnej `guardian_group` oraz własne rozmowy 1-na-1.

2. **Funkcje użyteczne dla pielgrzymów w terenie** (na podstawie zrzutu ekranu użytkownika i artykułu referencyjnego, z jawnym wykluczeniem własnych kont/profili społecznościowych, zdjęć/awatarów, dat urodzin oraz adresów domowych):
   - **Rozmowy 1-na-1 (`direct`):** napisanie bezpośrednio do współpielgrzyma z grupy/pielgrzymki lub personelu (`admin`/`opiekun`). Wybierak adresatów przez bezpieczny endpoint RODO zwraca wyłącznie `Imię N.` + rolę/grupę (zero e-maila, prywatnego numeru telefonu, PESEL, zdjęć). Rozmowy `direct` są prywatne wyłącznie dla `dm_participants` — nikt spoza tej dwójki (ani inni pielgrzymi, ani opiekunowie, ani administratorzy) nie może ich odczytać ani do nich pisać.
   - **Wzmianki i odpowiedzi (`Wzmianki i odpowiedzi`):**
     - Na liście pokojów chip filtrowania `Wszystkie` / `Grupy` / `Prywatne` / `Wzmianki i odpowiedzi` + licznik nieprzeczytanych wzmianek i odpowiedzi, oraz plakietka `@` na wierszu pokoju z nieodczytaną wzmianką.
     - W pokoju: odpowiedź z cytowaniem (`reply_to`, podgląd cytatu w kompozytorze i dymku z klikalnym przewinięciem do wiadomości źródłowej), autouzupełnianie `@all` i `@Imię` oraz powiadomienia.
     - Reakcje na wiadomość otwierane zarówno pojedynczym kliknięciem / długim przytrzymaniem palcem (mobile touch ≥ 44 px, bez blokowania przewijania), jak i kliknięciem menu wiadomości.
   - **Przypinanie wiadomości, ogłoszenia i przypomnienia z wygasaniem:**
     - Dedykowana kolekcja `chat_pins` z rodzajami `pin` (przypięta wiadomość), `announcement` (ogłoszenie), `reminder` (przypomnienie z opcjonalnym czasem wygaśnięcia i opcjonalnym odnośnikiem do `map_points` zamiast adresu domowego) oraz presetami czasu życia: `24h`, `7 dni`, `30 dni`, `bezterminowo`.
     - Pasek przypięcia/ogłoszenia przypięty pod nagłówkiem pokoju z licznikiem kolejnych ogłoszeń, rozwinięciem `Czytaj więcej`, autorem i możliwością przejścia do wiadomości lub punktu na mapie.
   - **Udostępnianie historii po dołączeniu (`Wyślij historię wiadomości`):**
     - Systemowy wpis powitalny przy dołączeniu uczestnika lub wywołaniu akcji `Wyślij historię wiadomości` przez opiekuna/organizatora — generuje czytelny komunikat systemowy z liczbą udostępnionych ostatnich wiadomości oraz zapisuje okno historii w pokoju.
   - **Wydzielony panel grupy/pokoju, wyciszenie, Status Dot i połączenie GSM (`tel:`):**
     - Kliknięcie nagłówka pokoju otwiera panel szczegółów pokoju/grupy: opis, lista członków (tylko `Imię N.` + rola z RODO-bezpiecznego katalogu), lista przypiętych ogłoszeń/przypomnień, przełącznik `Wycisz powiadomienia` (trwały w `chat_room_prefs.muted`, respektowany przez backend przy kolejkowaniu push), akcje organizatora (`Wyślij historię`, `Dodaj ogłoszenie/przypomnienie`, akcja wyeksportowania przypomnienia do kalendarza `.ics`).
     - Subtelny wskaźnik stanu (`Status Dot`): kropka aktywności / nieprzeczytania na ikonie pokoju (kolor grupy, bez zdjęć) oraz wskaźnik połączenia na żywo (online / synchronizacja / offline) w nagłówku czatu.
     - Szybki przycisk połączenia telefonicznego GSM (`tel:`) w nagłówku/panelu grupy, korzystający wyłącznie z oficjalnych numerów służbowych (`groups.leader_phone`, `pilgrimages.contact_phone`) — działa w terenie nawet bez pakietu danych.

3. **Nawigacja aplikacji pielgrzyma:**
   - W `BottomNav.vue` przycisk **Modlitewnik** sąsiaduje bezpośrednio ze **Śpiewnikiem** (`Plan` → `Modlitwy` → `Śpiewnik` → `Mapa` → `Czat`), zgodnie z kolejnością w `NavDrawer.vue`.

## 2. Architektura danych i reguły dostępu

### 2.1 Migracja `1751006300_chat_v2_extensions.js`

| Kolekcja | Nowe pola / zmiany |
| --- | --- |
| `chat_rooms` | `room_type` (`select`: `pilgrimage`, `group`, `direct`; domyślnie wyliczone z `group`), `dm_participants` (`relation -> users`, `maxSelect: 2`), `dm_pair_key` (`text`), `dm_labels` (`json`), `description` (`text`) |
| `chat_messages` | typ `"system"` w polu `type`, zdenormalizowane `room_type` (`text`), `dm_participants` (`relation -> users`, `maxSelect: 2`), `reply_to` (`relation -> chat_messages`), `reply_preview` (`text`), `reply_author_name` (`text`), `mentions` (`json`), `system_kind` (`text`), `system_meta` (`json`) |
| `chat_pins` (nowa) | `room` (`relation -> chat_rooms`), `message` (`relation -> chat_messages`), `pilgrimage` (`relation -> pilgrimages`), `group` (`relation -> groups`), `room_type` (`text`), `dm_participants` (`relation -> users`, `maxSelect: 2`), `kind` (`pin \| announcement \| reminder`), `title` (`text`), `body` (`text`), `map_point` (`relation -> map_points`), `author` (`relation -> users`), `author_name` (`text`), `expires_at` (`date`), `event_at` (`date`) |
| `chat_room_prefs` (nowa) | `room` (`relation -> chat_rooms`), `user` (`relation -> users`), `muted` (`bool`), `last_shared_at` (`date`) |

### 2.2 Zasada izolacji pokoi 1-na-1 (`direct`)

- Każda gałąź reguły dla pielgrzyma, opiekuna, admina i superadmina w `chat_rooms`, `chat_messages`, `chat_reactions`, `chat_polls`, `chat_poll_votes` oraz `chat_pins` ma warunek `room_type != "direct"`.
- Gałąź `direct`: `room_type = "direct" && dm_participants ?= @request.auth.id`.
- Gwarantuje to, że rozmowy 1-na-1 nie są dostępne ani dla innych uczestników pielgrzymki/grupy, ani dla administratorów czy superadmina.
- `chat_room_prefs` dopuszcza wyłącznie rekordy właściciela (`user = @request.auth.id`).

### 2.3 Endpointy hooka `apps/api/hooks/chatDirectory.pb.js`

- `GET /api/ordynariat/chat/directory?pilgrimage=<id>` — weryfikuje zalogowanie i członkostwo w pielgrzymce; zwraca `{ items: ChatDirectoryEntry[], selfRole, pilgrimagePhone }`, gdzie każdy wpis zawiera wyłącznie `userId`, `displayName` (`"Imię N."`), `roleLabel`, `groupId`, `groupName`, `isStaff`, `canCallPhone` / oficjalny `contactPhone` wyłącznie dla personelu/kierownika grupy.
- `POST /api/ordynariat/chat/direct` — przyjmuje `{ pilgrimageId, recipientUserId }`, sprawdza wspólne członkostwo w pielgrzymce, idempotentnie zwraca lub zakłada pokój `direct` z deterministycznym `dm_pair_key = "<pilgrimageId>:<uidA>:<uidB>"`.
- `POST /api/ordynariat/chat/rooms/:id/share-history` — weryfikuje rolę organizatora (`admin` / `superadmin`) lub opiekuna pokoju oraz publikuje wiadomość systemową z podsumowaniem ostatnich widocznych wiadomości.

## 3. Weryfikacja

- Jednostkowe (`npm run test`): testy `packages/shared`, `packages/api-client`, `packages/ui`, `apps/web` (w tym `appData.spec.ts` i `BottomNav.spec.ts`), `apps/admin` (`AdminChatStore.spec.ts`, `AdminChatViews.spec.ts`, `routes.spec.ts`) oraz `apps/api/tests/*`.
- Integracyjne (`node --test tests/integration/chat.test.mjs`): pozytywne i negatywne dla automatycznego dostępu `admin` do grup, całkowitej izolacji `direct`, ukrycia danych osobowych w `/api/ordynariat/chat/directory`, wygasania/praw `chat_pins`, wyciszania `chat_room_prefs` w `chat_push_outbox`, odpowiedzi/wzmianek i udostępniania historii.
- Spójność repozytorium: `npm run lint`, `npm run typecheck`, `npm run build`, `npm run backlog:validate`, `npm run docs:check`, `npm run check:migration-compat`.
- Weryfikacja na żywo w Docker Compose (`http://localhost:8080` i `http://localhost:8080/admin/`) przez Playwright.
