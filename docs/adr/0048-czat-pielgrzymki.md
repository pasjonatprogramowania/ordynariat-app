# ADR-0048: Czat pielgrzymki (pokoje, realtime, załączniki, ankiety, reakcje)

- **Status:** Zatwierdzony (implementacja zgodna z decyzjami; doprecyzowania poniżej)
- **Data:** 2026-11-12
- **Decydenci:** właściciel produktu (decyzje w rozmowie: PocketBase+Quasar, pokoje grupa+pielgrzymka, wszyscy zapisani uczestnicy+organizator, v1 bez panelu admina, załączniki na serwerze, WebP/WebM, brak E2E)
- **Dotyczy:** `apps/api/migrations/1751006000_chat_*.js`, `apps/api/hooks/chat*.pb.js`, `apps/push-worker/src/index.mjs`, `packages/shared`, `packages/api-client`, `apps/web/src/features/chat`, `docs/architecture/*`
- **Realizuje:** [ADR-0002](0002-backend-pocketbase.md) (PocketBase), [ADR-0014](0014-kontrakt-warstwy-danych.md) (kontrakt warstwy danych), [ADR-0005](0005-pwa-offline-first.md) (offline), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (RODO), [ADR-0012](0012-powiadomienia-push.md) (push), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md) (IndexedDB), [ADR-0038](0038-zalaczniki-file-upload.md) (pliki)

## Kontekst

Uczestnicy i organizatorzy potrzebują prostego czatu w aplikacji (styl WhatsApp) działającego w terenie i bez zasięgu: pokoje per pielgrzymka i per grupa, wiadomości tekstowe i załączniki (obrazy, nagrania, wideo, dowolne pliki), ankiety z głosowaniem, reakcje, rozpoznawanie linków, zakładki Multimedia/Pliki/Linki, synchronizacja między urządzeniami tego samego konta. Wymagania: niski koszt utrzymania, niezawodność, brak nowych serwerów i zależności npm, dane na naszym serwerze (UE/self-host), bez szyfrowania E2E.

## Decyzja

**Przyjmujemy czat natywny na PocketBase 0.40.5 + Quasar 2.35.2, bez zewnętrznego serwera i bez nowych zależności npm.**

1. **Kolekcje:** `chat_rooms`, `chat_messages`, `chat_reactions`, `chat_polls`, `chat_poll_votes`, `chat_push_outbox`. Załączniki przechowywane są w polu plikowym `attachments` kolekcji `chat_messages` (uproszczenie względem osobnej kolekcji metadanych: mniej relacji i reguł, spójne z backupem `pb_data`). Nazwy w `COLLECTIONS` (`packages/shared`).
2. **Pokoje:** jeden pokój pielgrzymki (`group=""`) i jeden pokój na grupę; tworzone/aktualizowane automatycznie hookiem i backfillem migracji.
3. **Członkostwo i reguły:** wyliczane z `participants` (status ≠ `cancelled`), `users.guardian_group`/`assigned_pilgrimage`, roli `admin`; konto demo **bez** dostępu do cudzych pokojów (brak klauzuli `DEMO`). Dostęp do wiadomości dziedziczony po pokoju. Reguły są filtrami — każda ma test pozytywny i negatywny. **Ryzyko PB 0.40.5:** `.some()` na zagnieżdżonych relacjach; jeśli test integracyjny go obali, stosujemy plan B — denormalizacja `pilgrimage`/`group` w `chat_messages` (reguła 1-poziomowa).
4. **Realtime:** `fetch` + parser SSE z nagłówkiem `Authorization` (nie `EventSource`), subskrypcje `chat_messages`, `chat_rooms`, `chat_reactions`, `chat_polls`, `chat_poll_votes`; dostarczanie respektuje reguły (PEN-10). To realizuje synchronizację między urządzeniami tego samego konta.
5. **Załączniki:** `FileField` w PocketBase (`pb_data`, nasz serwer). Klient przed uploadem konwertuje obrazy do **WebP**; dla audio/wideo stosuje **best-effort konwersję do WebM** tam, gdzie API przeglądarki (MediaRecorder/captureStream) na to pozwala, w przeciwnym razie wysyła oryginał. Inne typy plików bez konwersji. **Pobranie obrazu jako PNG:** konwersja po stronie klienta (canvas) tylko w momencie zapisu pliku przez użytkownika; serwer nie przechowuje PNG.
6. **Hooki (serwer):** `author` = `@request.auth.id`, `author_name` nadpisywane z `participants`/`users`, walidacja długości/typów/rozmiaru, sanitacja treści, wykrywanie linków → `link_urls`, aktualizacja `last_message_at`, enqueue push; operacje nigdy nie blokują zapisu.
7. **Offline:** wysyłka tekstu/reakcji/głosów/ankiet przez `writeQueue` z idempotencją; załączniki (multipart) wymagają połączenia w momencie wysyłki (do dopracowania kolejka uploadu). Odczyt: cache IndexedDB (ostatnie 50 wiadomości/pokój, TTL 7 dni, czyszczenie przy wylogowaniu/usunięciu konta). **Wyjątek od ADR-0014 § 5–6:** treść czatu (dane osobowe) może być cache’owana wyłącznie w **IndexedDB** (nie w `localStorage`), z limitem i TTL; znacznik „przeczytane” w `localStorage` przechowuje tylko timestamp pokoju, bez treści.
8. **Push:** `chat_push_outbox` per odbiorca (bez autora), treść skrócona i zsanityzowana, retencja 24 h, kasowanie po wysyłce; worker rozszerzony o ścieżkę per-odbiorca (obok istniejącej grupowej).
9. **UI:** `QChatMessage`, `QTabs` (Wiadomości/Multimedia/Pliki/Linki), `QFile`, linkify bez `v-html`, tokeny motywu, dotyk ≥44 px, stany ładowania/pusty/błąd/offline, piąta zakładka BottomNav.

## Konsekwencje

### Pozytywne
- 0 nowych serwerów i zależności; realtime, auth, reguły i pliki w jednym backendzie.
- Sync wielourządzeniowy „za darmo” przez SSE + reguły.
- Jedna, jawna polityka cache i retencji; dane plików w `pb_data` objęte backupem.

### Negatywne / koszty
- Wiadomości i załączniki to dane osobowe/treść rozmów — wzrost powierzchni RODO (retencja, eksport/usunięcie konta muszą uwzględnić czat).
- Cache w IndexedDB na urządzeniu (ryzyko utraty urządzenia) — mitygowane limitem 50/pokój, TTL 7 dni, czyszczeniem.
- Brak E2E: administrator serwera ma dostęp do treści (świadoma decyzja: prostota/utrzymanie).
- `.some()` w regułach może wymagać denormalizacji (dodatkowa migracja/plan B).
- Konwersja mediów w przeglądarce zależy od wsparcia kodeków (WebP/WebM/MediaRecorder).

### Neutralne
- `author_name` i `link_urls` to migawki/liczone przy zapisie — nie aktualizują się wstecz.
- Reakcje/ankiety to osobne kolekcje (łatwe reguły i agregacja) zamiast pól zagnieżdżonych.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tinode / Matrix / Rocket.Chat / Zulip | Drugi serwer/baza/auth/RODO; koszt RAM/utrzymania nieproporcjonalny (ADR-0002) |
| Hosted SDK (Sendbird/Stream) | Dane poza kontrolą/UE, brak offline, koszt, vendor lock-in |
| Vue chat kit (npm) | Małe/nieutrzymywane pakiety, kolizja z Quasar/ADR-0014, zbędny bundle |
| Konwersja mediów na serwerze (ffmpeg/sharp) | Nowe zależności natywne w obrazie API, trudniejsze utrzymanie |
| `EventSource` do SSE | Brak nagłówka `Authorization`; token w URL |

## Powiązane

- Spec: `docs/superpowers/specs/2026-11-12-czat-pielgrzymka-design.md`
- ADR: [0002](0002-backend-pocketbase.md), [0005](0005-pwa-offline-first.md), [0010](0010-lokalizacja-bezpieczenstwo-danych.md), [0012](0012-powiadomienia-push.md), [0014](0014-kontrakt-warstwy-danych.md), [0017](0017-kolejka-offline-natywny-indexeddb.md), [0038](0038-zalaczniki-file-upload.md)
- Dokumentacja: `docs/architecture/model-danych.md`, `docs/architecture/reguly-dostepu.md`, `docs/architecture/rodo.md`, `docs/architecture/api.md`
