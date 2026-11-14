# Plan wdrożenia: Panel komunikacji organizatora i rozszerzenia czatu v2 (E11 / Z-21)

> **Kontekst:** Realizacja po [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md) oraz specyfikacji [2026-11-12-komunikacja-admin-i-funkcje-design.md](../specs/2026-11-12-komunikacja-admin-i-funkcje-design.md). Pracujemy warstwami w TDD, bez zadawania pytań użytkownikowi.

## Faza 1: Backend PocketBase (`apps/api`)

1. **Migracja `apps/api/migrations/1751006300_chat_v2_extensions.js`** (E11-01):
   - Dodać pola do `chat_rooms` (`room_type`, `dm_participants`, `dm_pair_key`, `dm_labels`, `description`) + backfill istniejących pokojów.
   - Dodać pola do `chat_messages` (`room_type`, `dm_participants`, `reply_to`, `reply_preview`, `reply_author_name`, `mentions`, `system_kind`, `system_meta`, opcja `system` w `type`) + backfill istniejących wiadomości.
   - Utworzyć kolekcje `chat_pins` oraz `chat_room_prefs`.
   - Nadpisać reguły dostępu tak, by pokoje `direct` były ściśle izolowane wyłącznie dla `dm_participants`, a `admin`/`superadmin` widział wszystkie pokoje pielgrzymkowe i grupowe swojej/wybranej pielgrzymki.
2. **Hooki `apps/api/hooks/` i czyste moduły `lib/`** (E11-02):
   - Napisać failujące testy jednostkowe `apps/api/tests/chatDirectory.test.mjs`, następnie zaimplementować `apps/api/hooks/lib/chatDirectory.js` i `apps/api/hooks/chatDirectory.pb.js` (`GET /api/ordynariat/chat/directory`, `POST /api/ordynariat/chat/direct`, `POST /api/ordynariat/chat/rooms/:id/share-history`).
   - Dodać `apps/api/hooks/chatPins.pb.js` (walidacja członkostwa, obliczanie `expires_at`, autouzupełnianie `author_name`/`pilgrimage`/`group`/`room_type`/`dm_participants`) oraz `apps/api/hooks/chatRoomPrefs.pb.js`.
   - Rozszerzyć `apps/api/hooks/chatMessages.pb.js` o kopiowanie `room_type`/`dm_participants`, migawkę `reply_to`, walidację `mentions`, respektowanie `chat_room_prefs.muted` przy kolejkowaniu push oraz obsługę wiadomości `system`.
   - Rozszerzyć `apps/api/hooks/chatRooms.pb.js` (synchronizacja nazw/opisów grup i opcjonalna informacja systemowa przy nowym uczestniku) oraz `apps/api/hooks/retention.pb.js` + `apps/api/hooks/lib/gdpr.js` + `apps/api/hooks/gdpr.pb.js`.
3. **Dokumentacja modelu, reguł, RODO i testy integracyjne** (E11-01, E11-02, E11-10):
   - Zaktualizować `apps/api/migrations/expected-schema.json`, wygenerować ERD (`node scripts/gen-erd.mjs`), zaktualizować `model-danych.md`, `reguly-dostepu.md`, `api.md`, `rodo.md`.
   - Rozbudować i uruchomić `tests/integration/chat.test.mjs` przeciwko lokalnemu PocketBase (przypadki pozytywne i negatywne).

## Faza 2: Warstwa wspólna (`packages/shared`, `packages/api-client`, `packages/ui`)

4. **Kontrakt danych `@ordynariat/shared` i `@ordynariat/api-client`** (E11-03):
   - Napisać testy TDD w `packages/shared/src/chat.test.ts`, rozszerzyć stałe, schematy zod, typy, mappery oraz repozytoria (`ChatPinsRepository`, `ChatRoomPrefsRepository`, `ChatDirectoryRepository`, rozszerzony `ChatRoomsRepository` i `ChatMessagesRepository`).
5. **Komponenty współdzielone `@ordynariat/ui`** (E11-04, E11-05, E11-06, E11-07):
   - Wydzielić i rozwinąć w `packages/ui/src/components/chat/`: `ChatListPanel.vue`, `ChatRoomPanel.vue`, `ChatPollCard.vue`, `ChatPinBanner.vue`, `ChatRoomInfoDialog.vue`, `ChatNewDirectDialog.vue`, `ChatAnnouncementDialog.vue`.
   - Zarejestrować wszystkie używane ikony `mdi-*` w `apps/web/src/icon-set.ts` i zweryfikować `icons.spec.ts`.

## Faza 3: Aplikacje `apps/web` i `apps/admin`

6. **Integracja w `apps/web` + nawigacja Modlitewnik obok Śpiewnika** (E11-05, E11-06, E11-07, E11-09):
   - Zaktualizować `apps/web/src/stores/chat.ts`, `queue.ts`, `ChatListView.vue`, `ChatRoomView.vue`, `locales/pl.json`, `quasar-styles.sass`.
   - Przestawić kolejność w `apps/web/src/app/components/BottomNav.vue` tak, aby `Modlitwy` sąsiadowały ze `Śpiewnikiem` i dodać test `BottomNav.spec.ts`.
7. **Panel komunikacji w `apps/admin`** (E11-08):
   - Utworzyć `apps/admin/src/stores/chat.ts` spięty z `adminContext` i `adminSession`, `AdminChatListView.vue`, `AdminChatRoomView.vue`, trasy `/komunikacja` i `/komunikacja/:roomId`, wpis nawigacji w `apps/admin/src/App.vue` z licznikiem nieprzeczytanych oraz testy (`AdminChatStore.spec.ts`, `AdminChatViews.spec.ts`, `routes.spec.ts`).

## Faza 4: Seed, bramka jakości, Docker Compose i raport końcowy

8. **Seed + końcowa weryfikacja + raport** (E11-10):
   - Rozszerzyć `apps/api/seed/seed.mjs` idempotentnie o przykładowe przypięcie/przypomnienie i wiadomość z odpowiedzią/wzmianką.
   - Wykonać `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run backlog:validate`, `npm run docs:check`, `npm run check:migration-compat`, `node --test tests/integration/chat.test.mjs`.
   - Przebudować kontenery (`npm run docker:up`), sprawdzić obie aplikacje (`/` i `/admin/`) w Playwright, odhaczyć pozycje w `Z-21.md` i zapisać raport końcowy.
