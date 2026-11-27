# ADR-0055: Foldery i kolory pokojów czatu per użytkownik oraz edycja przypięć

- **Status:** Zatwierdzony
- **Data:** 2026-11-27
- **Decydenci:** zespół produktu i architektury (rozszerzenie UX czatu, 2026-11)
- **Dotyczy:** `apps/api/migrations/1751007600_chat_prefs_and_pins_update.js`, `apps/api/hooks/chatRoomPrefs.pb.js`, `apps/api/hooks/chatPins.pb.js`, `packages/shared/`, `packages/api-client/src/repositories/chatRepo.ts`, `packages/ui/src/components/chat/`

## Kontekst

Użytkownicy (pielgrzymi, opiekunowie, organizatorzy) widzą na liście wiele pokoi czatu (kanał pielgrzymki, grupy, rozmowy 1-na-1) i potrzebują własnej, prywatnej organizacji (podział na foldery, np. „Grupa X”, oraz kolorowe oznaczenie pokoju), niezmieniającej widoku innych osób. Dodatkowo w pokoju czatu brakuje pełnego zarządzania przypiętymi wiadomościami/ogłoszeniami (przegląd wszystkich wpisów wraz z wygasłymi, edycja tytułu/treści/ważności, usuwanie), a `chat_pins.updateRule` nie obejmowała opiekuna grupy mimo analogicznego prawa do usuwania w `deleteRule`.

## Decyzja

1. **Rozszerzamy istniejącą kolekcję `chat_room_prefs` o dwa opcjonalne pola per `(room, user)`:**
   - `folder` (`TextField`, opcjonalny, maks. 60 znaków po sanityzacji) — prywatna nazwa folderu nadana przez użytkownika;
   - `color` (`TextField`, opcjonalny, maks. 24 znaków) — nazwa tokenu koloru z zamkniętej listy `'' | 'teal' | 'green' | 'amber' | 'blue' | 'purple' | 'rose' | 'slate'`.
2. **Spójne mapowanie wizualne na tokenach CSS.** Każdy klucz koloru odpowiada zmiennym motywu `--q-chat-tag-*` w `packages/ui/src/styles/quasar-surfaces.css` (osobno jasny i ciemny motyw), bez surowych heksów w komponentach `.vue`.
3. **Zarządzanie przypięciami (`chat_pins`).** Dodajemy metodę `ChatPinsRepository.update`, wyrównujemy `chat_pins.updateRule` do `deleteRule` (opiekun własnej grupy może edytować przypięcia w pokoju grupy) wraz z hookiem `onRecordUpdateRequest` w `chatPins.pb.js` zachowującym pola niemutowalne (`room`, `pilgrimage`, `group`, `room_type`, `dm_participants`, `author`, `author_name`).

## Konsekwencje

### Pozytywne
- Prywatne foldery i kolory przeżywają zmianę urządzenia/przeglądarki bez osobnej kolekcji i bez wpływu na reguły dostępu innych użytkowników (`listRule`/`viewRule`/`createRule`/`updateRule`: `user = @request.auth.id`).
- Opiekun i organizator mogą w jednym oknie („Zarządzaj przypiętymi”) edytować oraz odpinać/usuwać ogłoszenia, przypomnienia i przypięte wiadomości.

### Negatywne / koszty
- Zamknięta lista 7 kolorów ogranicza dowolny wybór z palety RGB, ale gwarantuje czytelny kontrast WCAG w trybie jasnym i ciemnym oraz prostą walidację po stronie PocketBase.

### Neutralne
- Istniejące rekordy `chat_room_prefs` (wyciszenie powiadomień) pozostają poprawne przy pustych `folder` i `color`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Przechowywanie folderów i kolorów wyłącznie w `localStorage` | Użytkownik traci podział na foldery po przelogowaniu lub zmianie telefonu/przeglądarki |
| Osobna kolekcja `chat_folders` + relacja M:N | Nadmiarowy model danych i dodatkowe migracje/reguły dostępu dla pojedynczej etykiety tekstowej per pokój |
| Dowolny kolor hex od użytkownika | Narusza `AGENTS.md § 8.3` i psuje kontrast w trybie ciemnym |

## Powiązane

- [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md)
- `docs/architecture/model-danych.md`
