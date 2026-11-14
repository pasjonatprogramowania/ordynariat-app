# TODO: czat (ADR-0048) - poprawki runtime/do wprowadzenia

> **Status: LEGACY (ADR-0050)** — czat jest funkcją testową; nie rozwijać, możliwy do usunięcia. Pozycje poniżej traktować jako historyczne.

Źródło: analiza runtime na PocketBase 0.40.5 (tymczasowa baza w `.tmp-tests`, bez zmian w śledzonych plikach repo podczas próby) + testy jednostkowe/docs.

## Krytyczne (blokujące)

- [x] **K-1 Migracja nie startuje** — `ADMIN_OF_PILGRIMAGE` zastąpione `ADMIN_OF`; świeża baza PB 0.40.5 startuje, migracje przechodzą, `/api/health` = 200. Zweryfikowane na tymczasowej bazie i na żywym kontenerze (`Applied 1751006100`, `Applied 1751006200`).
- [x] **K-2 createRule vs payload klienta (400 na create)** — `chat_messages` i `chat_polls`: reguła create = `@request.auth.id != ""` (hook ustawia `author` i waliduje członkostwo). `chat_reactions`/`chat_poll_votes` zachowują `user = @request.auth.id` (klient wysyła `user`). Zweryfikowane live: wiadomość i ankieta bez pola `author` → 200. Dodano migracje naprawcze dla baz, które zdążyły zastosować wersję roboczą.
  - Pliki: `apps/api/migrations/1751006000_chat_collections.js` (createRule messages/polls), `apps/api/migrations/expected-schema.json`, `docs/architecture/reguly-dostepu.md`.
  - Klient: `packages/api-client/src/repositories/chatRepo.ts` (`sendText`, `sendWithFiles`, `polls.create` wysyła `author: ''`), `apps/web/src/app/queue.ts` (`chat.message.send`, `chat.poll.create`), `apps/web/src/stores/chat.ts` (`createPoll` przez `sessionClient.create`).
  - Decyzja: uprościć reguły do `@request.auth.id != ""` (hook i tak ustawia/weryfikuje autora i członkostwo) **albo** zawsze wysyłać `author=userId` z klienta/kolejki. Dodać test integracyjny (+/-).
- [x] **K-3 JSONField w JSVM (PB 0.40.5)** — `chatPolls.pb.js` i `chatPollVotes.pb.js` odczytują `options` przez `getString`/`JSON.parse` z fallbackami i normalizują zapis. Zweryfikowane live: ankieta bez `author` → 200, głos na otwartą → 200, błędna opcja/closed → 400. Test integracyjny w `tests/integration/chat.test.mjs`.
  - `apps/api/hooks/chatPolls.pb.js`: walidacja opcji (`opts.length > 10` błędnie dla poprawnych ankiet). Odczyt przez `record.getString('options')`/`JSON.parse(...)`.
  - `apps/api/hooks/chatPollVotes.pb.js`: walidacja `option_id` zawsze fail (`Nieprawidłowa opcja`). Odczyt opcji z `poll.getString('options')`.
  - Dodać testy integracyjne: utworzenie ankiety, głos na otwartą, odrzucenie błędnej opcji.
- [x] **K-4 `fail()` połykane przez `try/catch`** — walidacje `closes_at`, limit single-vote i limit załączników poza ignorującym `catch`. Zweryfikowane live: drugi głos single-choice → 400, głos na zamkniętą ankietę → 400. Test integracyjny w `tests/integration/chat.test.mjs`.
  - `apps/api/hooks/chatPollVotes.pb.js`: sprawdzenie `closes_at` i limit 1 głosu (`!multi`) — wyciągnąć `fail(...)` poza `try/catch`.
  - `apps/api/hooks/chatMessages.pb.js`: limit `MAX_ATTACHMENTS` (`files.length > helpers.MAX_ATTACHMENTS`) — nie może być w `catch` ignorującym błąd.
  - Dodać testy integracyjne: głos na zamkniętą ankietę (400), drugi głos w ankiecie single-choice (400), nadmiar załączników.

## Wysokie/średnie

- [x] **B-1 Test jednostkowy shared** — dodano `validation.room` do `packages/shared/src/locales/pl.json`; docelowe testy shared/chat/api-client/constants przechodzą.
- [x] **B-2 RODO deletion order** — `gdpr.pb.js` usuwa `chat_messages` przed `chat_polls` (po reakcjach/głosach). Zweryfikowane testem integracyjnym w `tests/integration/chat.test.mjs` (`/api/ordynariat/gdpr/deletion-request` + `deletion-confirm` dla autora wiadomości i ankiety → 200, rekordy `users` i `chat_polls` usunięte → 404).
- [x] **B-3 Reguły `chat_poll_votes`/dostęp grupowy** — zweryfikowane live na PB 0.40.5: uczestnik grupy A nie widzi ankiet ani głosów grupy B (`0` wyników), outsider nie widzi pokoi i nie głosuje. Test w `tests/integration/chat.test.mjs`.

## Standardy / higiena (AGENTS/ADR)

- [x] **Testy integracyjne czatu (ADR-0048 pkt 3, wymagane)** — dodano `tests/integration/chat.test.mjs`: widoczność pokoi, create/read messages, create poll, vote (open/closed/single), reakcje, outsider, izolacja grup (B-3), role `opiekun`/`admin`, status `cancelled`, RODO usunięcie konta z ankietą (B-2).
- [x] **Warstwa danych** — store `createPoll` używa `repos.messages.sendPollMessage` w `packages/api-client`; usunięto bezpośrednie tworzenie wiadomości poll przez `sessionClient.create`.
- [x] **UI** — `ChatRoomView.vue`: linki używają klucza `${i}-${u}`.
- [ ] **Pliki niezwiązane w working tree** — `apps/web/public/images/pilgrimages/67pmi-insigne-v3.{png,jpg}` (nieśledzone): usunąć lub świadomie dodać w osobnym commicie po decyzji.
- [ ] **Załączniki offline** — upload plików (multipart) nie jest kolejkowany po powrocie sieci; udokumentowane w ADR-0048 pkt 7.
- [x] **BottomNav `dense`/dotyk** — `BottomNav.vue` ma `min-height: 48px` na `q-tabs` i `min-height: 44px` na każdym `q-route-tab` (bez `dense`, zgodne z ADR-0048/AGENTS §14).

## Seed / dane przykładowe (zadanie użytkownika)

- [x] Dodać przykładowe rozmowy, wypowiedzi ludzi i ankietę dla pielgrzymek seedowanych w `apps/api/seed/seed-pilgrimages.mjs` (helper `seedChatForPilgrimage` + demo użytkownicy czatu).
- [x] Dodać analogiczne przykładowe dane czatu do `apps/api/seed/seed.mjs` (demo `pielgrzymka-demo-2026`).
- [x] Seed uruchomiony na żywym PB: każda z 4 pielgrzymek ma 4 pokoje, w każdym 4 wiadomości (3 tekstowe + wiadomość ankiety) i 1 ankietę; ponowne uruchomienie nie duplikuje (`seed-pilgrimages.mjs`, `seed.mjs`).
- [x] (Opcjonalnie) seed głosów przykładowych na ankietę (`chat_poll_votes`) dodany w `seed.mjs` i `seed-pilgrimages.mjs`.

## Build/deploy (lokalnie)

- [x] Przebudować obrazy po poprawkach: `docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml build` (api/web/admin/push-worker).
- [x] `docker compose ... up -d` po rebuildzie — kontenery muszą używać nowych obrazów (wcześniej `api` unhealthy przez błąd migracji w starym obrazie).
- [x] Po naprawach: ponowny rebuild `api`, restart kontenera, `Applied 1751006100/1751006200`, `/api/health` = 200, reguły live zgodne z `expected-schema.json`, dane czatu obecne. Web zawiera `mdi-chat-outline` i wpis `nav.chat` w zbudowanych assetach.
- [ ] PWA/SW cache: po zmianach web wymagany hard refresh/wyczyszczenie danych strony; w przeglądarce użytkownika nadal może być stary bundle.

## Status weryfikacji (ostatni)

- `npm run typecheck`: OK (web/admin/api-client/shared/ui)
- `npx eslint apps packages --quiet`: OK
- `npm run docs:check`: OK (ADR-ów: 48, naruszeń: 0; ERD zgodny z migracjami)
- `vitest.docs.config.ts`: 94/94 OK
- chat/shared/api-client/constants vitest: 33/33 OK
- `node --test tests/integration/chat.test.mjs`: 1/1 OK (PB 0.40.5, żywy harness — pokoje, wiadomości, ankiety, głosy, opiekun, admin, cancelled, B-2 RODO, B-3 izolacja grup)
- ad hoc probe PB 0.40.5 (22 asercje): ALL_CHECKS_PASSED (K-2/K-3/K-4/B-3)
- żywe dane: rooms=16, messages=64, polls=16 (4 pielgrzymki × 4 pokoje × 4 wiadomości/1 ankieta)
- live reguły: messages/polls `@request.auth.id != ""`; reactions/votes `@request.auth.id != "" && user = @request.auth.id`
- pełna bramka repo (`npm run test`, `npm run build`, E2E): nieuruchomiona w całości

## Demo i dane przykładowe

- Konto demo pielgrzyma ma `demo_all_pilgrimages=true`; reguły czatu nie mają klauzuli `DEMO` (ADR-0048). Seed `seed.mjs` wiąże konto demo z fikcyjnym uczestnikiem pielgrzymki demo (grupa „Grupa św. Krzysztofa”), więc demo widzi 2 pokoje: pielgrzymki i grupy, każdy z 4 wiadomościami i 1 ankietą. Inne pielgrzymki pozostają bez czatu dla demo.
- Zweryfikowano `POST /api/ordynariat/demo-login` → 200, `chat_rooms` = 2, messages/polls = 4/1 na pokój.
