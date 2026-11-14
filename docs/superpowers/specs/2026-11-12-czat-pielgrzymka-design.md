# Projekt: czat pielgrzymki (WhatsApp-podobny) w aplikacji pielgrzyma

- **Data:** 2026-11-12
- **Gałąź:** `feat/chat-pielgrzymka` (od `master`)
- **Status:** do zatwierdzenia
- **Decyzje właściciela produktu:** pokoje na grupę + na pielgrzymkę; pisze wszyscy zapisani
  uczestnicy i organizator; w v1 panel organizatora **nie** ma widoku czatu.

## 1. Intencja

Pielgrzym i organizator mają porozmawiać w aplikacji, w terenie, bez zasięgu — tak jak
w WhatsApp: lista rozmów, wątek z bańkami, wiadomości przychodzące na żywo, powiadomienie
push, możliwość napisania bez sieci.

## 2. Co jest gotowe w repo (nie wymyślać)

| Zasób | Gdzie | Użycie w czacie |
| --- | --- | --- |
| PocketBase 0.40.5, realtime SSE | `apps/api`, ADR-0002 §Neutralne | strumień wiadomości bez nowej infrastruktury |
| SSE działa i jest chroniony regułami | `tests/integration/access-rules/penetration.test.mjs:255` (PEN-10) | dowód, że dostarczanie zdarzeń respektuje reguły |
| `QChatMessage` | Quasar 2.35.2 (już w `package.json`) | bańki wiadomości, **0 kB** dodatkowego bundla |
| Kolejka zapisów offline (IndexedDB, klucz idempotencji) | `packages/api-client/src/queue/writeQueue.ts` | wysyłka wiadomości bez sieci |
| Własny klient HTTP, `Result<T>` | `packages/api-client/src/http.ts` | repozytorium czatu |
| Push FCM | `apps/push-worker`, `hooks/pushNotifications.pb.js` | powiadomienie o nowej wiadomości |
| Reguły dostępu — idiom | `apps/api/migrations/1751002300_security_api_rules.js` | nowe reguły w tym samym stylu |
| Stosowane nazwy kolekcji | `packages/shared/src/constants.ts` (`COLLECTIONS`) | `chatRooms`, `chatMessages` |

## 3. Rozważone podejścia

| Podejście | Ocena | Dlaczego |
| --- | --- | --- |
| **PocketBase native + Quasar** (wybrane) | 0 nowych kontenerów, 0 nowych zależności npm, 1 ADR | backend i UI są już w repo i mają dokładnie potrzebne prymitywy: reguły dostępu, SSE, `QChatMessage` |
| Osobny serwer czatu (Tinode) | odrzucone | drugi model użytkowników, druga baza, drugi RODO, brak integracji z PWA; ~2–3 tyg. zamiast ~2 dni |
| Rocket.Chat / Zulip / Matrix / Chatwoot | odrzucone | Chatwoot wymaga 8 GB RAM + Postgres + Redis, Rocket.Chat ciągnie MongoDB — przekracza 2 vCPU / 2 GB z ADR-0002 |
| Hosted SDK (Sendbird, Stream, Tencent IM) | odrzucone | ADR-0010 wymaga danych w UE i self-hostingu; brak offline; koszt per użytkownik |
| Vue chat kit (`vue3-chat-ui`, `vue-chat-ui`, `chat-vue`) | odrzucone | 41 / 24 / 49 pobrań mies.; 1,5–6,4 MB rozpakowanego; własny store i CSS kolidują z ADR-0014 i tokenami Quasara. `vue-chat-bubble` ma repo `yourusername/…` (szablon) |

**Decyzja:** czat budujemy na PocketBase (realtime + reguły) i Quasar (`QChatMessage`).
Nie dodajemy żadnej zależności npm ani kontenera.

## 4. Model danych

Trzy nowe kolekcje. Nazwy w `COLLECTIONS` (`packages/shared/src/constants.ts`):
`chatRooms`, `chatMessages`, `chatPushOutbox`.

### 4.1 `chat_rooms`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | kontekst pielgrzymki |
| `group` | relation → `groups` | nie | **puste = pokój pielgrzymki**; niepuste = pokój grupy |
| `name` | text | tak | migawka nazwy (pielgrzymki lub grupy) |
| `last_message_at` | date | nie | sortowanie listy rozmów; aktualizowane hookiem |
| `created` / `updated` | autodate | — | standard repo |

Indeksy: `idx_chat_rooms_pilgrimage`, `idx_chat_rooms_group`,
`idx_chat_rooms_pilgrimage_group` (unikalny na parę).

Pokój powstaje **automatycznie** (hook `apps/api/hooks/chatRooms.pb.js`):
- przy utworzeniu pielgrzymki → pokój pielgrzymki;
- przy utworzeniu grupy → pokój grupy;
- przy zmianie nazwy pielgrzymki lub grupy → aktualizacja `name`;
- migracja uzupełnia pokój dla pielgrzymek i grup istniejących przed wdrożeniem.

### 4.2 `chat_messages`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `room` | relation → `chat_rooms` | tak | pokój |
| `author` | relation → `users` | tak | autor (do reguł i audytu) |
| `author_name` | text | tak | migawka imienia do wyświetlenia (np. „Anna K."); **serwer ją ustawia**, nie klient |
| `body` | text | tak | treść, max 2000 znaków |
| `created` / `updated` | autodate | — | standard repo |

Indeksy: `idx_chat_messages_room_created` (`room`, `created`).

Nie ma: `deleted_at`, `edited_at`, załączników, reakcji — świadomie (patrz § 9).

### 4.3 `chat_push_outbox`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `user` | relation → `users` | tak | **jeden odbiorca** (precyzyjne, bez wycieku między pokojami) |
| `room` | relation → `chat_rooms` | tak | pokój (kontekst i link w powiadomieniu) |
| `title` | text | tak | nazwa pokoju |
| `body` | text | tak | „Autor: treść (skrócona do 120 znaków)" |
| `url` | text | tak | `/chat/<roomId>` |
| `attempts` / `last_error` / `sent_at` | number / text / date | — | jak w `push_outbox` |

Wiersze kasowane są **natychmiast po udanej wysyłce**; nieudane mają retencję 24 h.
Kolejka **zawiera treść wiadomości** — to świadoma zmiana wobec `push_outbox`
(który treści nie zawiera). Wymaga wpisu w `docs/architecture/rodo.md` i w tabeli retencji
`docs/architecture/model-danych.md`.

## 5. Reguły dostępu — najważniejsza część

Idiom z `1751002300_security_api_rules.js`:
`SUPER = '@request.auth.is_superadmin = true'`,
`ADMIN_OF(f) = '(@request.auth.role = "admin" && f = @request.auth.assigned_pilgrimage)'`,
`DEMO = '@request.auth.demo_all_pilgrimages = true'`.

### 5.1 Członkostwo (wyliczane na żywo, bez denormalizacji)

Członkostwo **nie jest kopiowane** do pokoju. Reguła liczy je z `participants`, więc
anulowanie zapisu natychmiast odbiera dostęp — nie ma stanu, który się rozjedzie.

- **pokój pielgrzymki** (`group = ""`): zapisany uczestnik tej pielgrzymki,
  albo opiekun przypisany do tej pielgrzymki, albo admin tej pielgrzymki;
- **pokój grupy** (`group != ""`): uczestnik tej grupy, albo opiekun tej grupy,
  albo admin tej pielgrzymki.

### 5.2 Reguły `chat_rooms`

```
listRule = viewRule =
  SUPER
  || (group = "" && pilgrimage.participants.some(user = @request.auth.id && status != "cancelled"))
  || (group != "" && group.participants.some(user = @request.auth.id && status != "cancelled"))
  || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group != "" && group = @request.auth.guardian_group && pilgrimage = @request.auth.assigned_pilgrimage)
  || (@request.auth.role = "opiekun" && group = "" && pilgrimage = @request.auth.assigned_pilgrimage)
  || ADMIN_OF("pilgrimage")

createRule = updateRule = deleteRule = SUPER   // pokoje zakłada hook, nie użytkownik
```

**Konto demo (`DEMO`) celowo NIE ma tu wyjątku.** Konto demo widzi treści wszystkich
opublikowanych pielgrzymek, ale czat jest przestrzenią prywatną — demo widzi tylko pokój,
w którym ma zapis. Gdyby `DEMO` widział wszystkie pokoje, konto demo ujawniałoby
rozmowy prawdziwych pielgrzymek.

### 5.3 Reguły `chat_messages`

```
listRule = viewRule =
  SUPER
  || (room.group = "" && room.pilgrimage.participants.some(user = @request.auth.id && status != "cancelled"))
  || (room.group != "" && room.participants.some(user = @request.auth.id && status != "cancelled"))
  || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group != "" && room.group = @request.auth.guardian_group && room.pilgrimage = @request.auth.assigned_pilgrimage)
  || (@request.auth.role = "opiekun" && room.group = "" && room.pilgrimage = @request.auth.assigned_pilgrimage)
  || (@request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage)

createRule =
  (listRule) && author = @request.auth.id

updateRule = author = @request.auth.id   // edycja własnej treści
deleteRule = author = @request.auth.id || (@request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage)
```

`updateRule` jest zawężona do autora: treść wiadomości można poprawić, dopóki nikt inny
jej nie widział — w v1 nie śledzimy tego, więc **edycja jest wyłączona** (`updateRule = null`),
a poprawia się przez usunięcie i napisanie od nowa. Wystarczy `deleteRule`.

### 5.4 Walidacja po stronie serwera (hook, nie tylko reguła)

Reguły są filtrami — literówka nie wywala aplikacji, tylko cicho przepuszcza dane.
Hook `apps/api/hooks/chatMessages.pb.js` pilnuje:

1. `author` = zalogowany użytkownik (reguła to już robi, hook weryfikuje).
2. `author_name` **zawsze** nadpisywane nazwą z rekordu `participants` danej pielgrzymki
   (dla organizatora: `users.name`, a gdy puste — „Organizator").
3. `body` po przycięciu do 2000 znaków, bez tagów HTML (Quasar renderuje tekst, nie HTML —
   zakaz `v-html` z AGENTS.md § 5).
4. Po zapisie wiadomości: aktualizacja `chat_rooms.last_message_at` oraz enqueue powiadomień.

## 6. Realtime

- Klient SSE w `packages/api-client/src/realtime/sse.ts`.
- **`fetch` + ręczny parser SSE, nie `EventSource`** — `EventSource` nie przyjmuje
  nagłówka `Authorization`, a token w URL (`?token=`) wycieka do logów i cache.
  Parser jest już sprawdzony w `penetration.test.mjs` (PEN-10) — ten sam format ramek.
- Subskrypcja: `POST /api/realtime` z `{ clientId, subscriptions: ["chat_messages", "chat_rooms"] }`.
  Dostarczanie zdarzeń respektuje `listRule` kolekcji (PEN-10), więc subskrypcja
  `chat_messages` **nie** wyciekła cudzych wiadomości — nie trzeba filtra po pokoju.
- Reconnect: backoff 1 s → 30 s, ponowienie po `online` (kompozycja `useNetworkStatus`).
- Token wygasa → SSE przerywa → klient wraca do logowania (`onUnauthorized` z ADR-0014 § 7).

## 7. Offline

| Potrzeba | Rozwiązanie |
| --- | --- |
| Wysyłka bez sieci | `writeQueue` — nowy `WriteKind: 'chat.send'`, klucz idempotencji z `writeQueue` (bez duplikatu po timeout) |
| Odczyt historii bez sieci | **cache IndexedDB**: ostatnie 50 wiadomości na pokój, TTL 7 dni, kasowane przy wylogowaniu i usunięciu konta |
| Brak sieci | banner „Brak połączenia — wiadomość zostanie wysłana później" (wzór z `OfflineQueueBanner.vue`) |

**To wymaga nowego ADR.** ADR-0014 § 5 mówi: „Cache jest wyłącznie w `localStorage`.
Nie IndexedDB" — ten zapis trzyma wyłącznie kolejkę zapisów. Chat zmienia to świadomie:
treść wiadomości to dane osobowe i **nigdy nie trafia do `localStorage`** — tylko do
IndexedDB (jak kolejka), z TTL i czyszczeniem przy wylogowaniu.

Stan „przeczytane" (`localStorage`, klucz `ordynariat:chat:read:<roomId>`) to tylko znacznik
czasu — **nie treść**. Nowy ADR opisuje wyjątek jawnie.

## 8. Push

- Hook `onRecordAfterCreateSuccess` na `chat_messages`:
  1. rozwiązuje odbiorców pokoju (uczestnicy + opiekun + admin, bez autora),
  2. zapisuje po jednym wierszu `chat_push_outbox` na odbiorcę,
  3. **nigdy nie blokuje zapisu wiadomości** (try/catch, wzór z `pushNotifications.pb.js`).
- `apps/push-worker`: nowa ścieżka — `chat_push_outbox` przetwarzany **per odbiorca**
  (obecna ścieżka grupuje po pielgrzymce i throttluje 15 min; tej nie ruszamy).
- Treść powiadomienia: nazwa pokoju + „Autor: treść" (skrócona, zsanityzowana).
- Błąd wysyłki nie może zablokować czatu — powiadomienie jest best-effort.

## 9. Zakres

### W v1
1. Lista rozmów (`/chat`): pokoje aktywnej pielgrzymki, sortowanie po `last_message_at`,
   kropka „są nowe wiadomości", ostatnia treść, przycisk „Odśwież".
2. Wątek (`/chat/:roomId`): bańki `QChatMessage`, nazwa autora, godzina, separator daty,
   przewijanie w górę ładuje starsze wiadomości (paginacja po `created`), auto-scroll na dół.
3. Wysyłka: **tylko tekst**, optymistycznie, stan „w kolejce" / „wysłano" / „błąd".
4. Realtime: nowa wiadomość w otwartym pokoju + odświeżenie listy rozmów.
5. Offline: wysyłka w kolejce + ostatnie 50 wiadomości z cache.
6. Push o nowej wiadomości.
7. i18n PL/EN (`apps/web/src/locales`).

### Świadomie poza v1
Załączniki (obrazy, pliki), wiadomości głosowe, reakcje, edycja treści, „przeczytane",
wątki odpowiedzi, cytowanie, wyszukiwanie w czacie, wirtualizacja listy, **widok czatu
w panelu organizatora** (decyzja właściciela) moderacja w UI (usuwanie i przypinanie
działa przez API/panel PocketBase, nie przez aplikację).

## 10. Interfejs (niezmienniki § 8.3 i § 14)

- Wejście: **piąta zakładka w `BottomNav`** („Czat", `mdi-message-text-outline`) z kropką
  przy nieprzeczytanych. Zakładka nie dokłada się do `QPage` — to route pełnoekranowy
  wewnątrz istniejącego `AppShell`.
- Paleta i font wg `packages/ui` (primary `#34474D`, tło `#D2D1CB`, Poppins),
  `border-radius` 12–16 px, **wyłącznie komponenty Quasara** (ADR-0015), zero własnego CSS.
- Dotyk: min. 44×44 px, pole tekstowe 16 px (`type="text"`, `inputmode="text"`),
  `env(safe-area-inset-bottom)` pod polem wysyłki.
- Stany: szkielet (`QSkeleton` z `aria-hidden`) podczas ładowania, pusty stan po załadowaniu,
  stan błędu z akcją „Spróbuj ponownie" — bez martwych ekranów.
- Ciemny motyw: wszystkie kolory przez tokeny motywu, nie wartości heksadecymalne.

## 11. Pliki do zmiany

**Baza i API**
- `apps/api/migrations/1751006000_chat_collections.js` — nowe kolekcje + reguły + backfill pokojów.
- `apps/api/hooks/chatRooms.pb.js` — tworzenie/aktualizacja pokojów.
- `apps/api/hooks/chatMessages.pb.js` — walidacja, `author_name`, `last_message_at`, enqueue push.
- `apps/api/hooks/lib/chat.js` — wspólne helpery (rozwiązanie odbiorców, nazwa autora).
- `apps/push-worker/src/index.mjs` — ścieżka per-odbiorca dla `chat_push_outbox`.
- `apps/api/tests/`, `tests/integration/` — reguły, negatywne, realtime.

**Warstwa danych**
- `packages/shared/src/constants.ts` — `chatRooms`, `chatMessages`, `chatPushOutbox`.
- `packages/shared/src/types.ts`, `packages/shared/src/mappers/` — typy i mapery.
- `packages/shared/src/validation.ts` — walidacja treści wiadomości (zod).
- `packages/api-client/src/repositories/chatRepo.ts` — list pokojów, list wiadomości, wyślij, usuń.
- `packages/api-client/src/realtime/sse.ts` — klient SSE.
- `packages/api-client/src/queue/types.ts` — `WriteKind: 'chat.send'`.
- `packages/api-client/src/queue/chatCache.ts` — cache IndexedDB (50 wiadomości / pokój).

**Aplikacja pielgrzyma**
- `apps/web/src/features/chat/` — `ChatView.vue`, `ChatRoomView.vue`, `ChatMessageList.vue`,
  `ChatComposer.vue`, `useChatRooms.ts`, `useChatMessages.ts`, testy.
- `apps/web/src/app/components/BottomNav.vue` — zakładka + kropka.
- `apps/web/src/router/index.ts` — trasy `/chat`, `/chat/:roomId`.
- `apps/web/src/locales/` — PL/EN.
- `apps/web/src/app/queue.ts` — sender dla `chat.send`.

**Dokumentacja**
- `docs/adr/0048-czat-pielgrzymki.md` — nowy ADR (model, reguły, wyjątek z ADR-0014 § 5–6,
  retencja, push).
- `docs/adr/README.md` — wiersz w indeksie.
- `docs/architecture/model-danych.md` — nowe kolekcje + reguły + tabela retencji.
- `docs/architecture/reguly-dostepu.md` — nowe reguły w tabeli.
- `docs/architecture/rodo.md` — cel przetwarzania (treść wiadomości, podstawa prawna),
  retencja cache i kolejki push.
- `docs/architecture/api.md` — endpointy.

## 12. Testy (kryteria akceptacji)

| # | Test | Typ |
| --- | --- | --- |
| 1 | Uczestnik widzi pokój pielgrzymki i pokój swojej grupy; **nie** widzi pokoju innej grupy | integracyjny (reguły, ujemny) |
| 2 | Uczestnik z innej pielgrzymki nie widzi żadnego pokoju ani wiadomości | integracyjny (ujemny) |
| 3 | Opiekun widzi pokój swojej grupy i pielgrzymki, nie cudzej grupy | integracyjny |
| 4 | Admin widzi pokoje swojej pielgrzymki | integracyjny |
| 5 | Konto demo **nie** widzi cudzych pokojów | integracyjny (ujemny) |
| 6 | Użytkownik nie może wysłać wiadomości `author =` innego użytkownika | integracyjny (ujemny) |
| 7 | `author_name` ustawiane przez serwer, nie przez klienta | integracyjny |
| 8 | Subskrypcja SSE nie dostarcza wiadomości z cudzego pokoju | integracyjny (PEN-10 wzorem) |
| 9 | Wiadomość wysłana offline trafia do kolejki i wysyła się po powrocie sieci, bez duplikatu | jednostkowy (writeQueue) |
| 10 | Anulowany zapis traci dostęp do pokoju natychmiast | integracyjny |
| 11 | Mapery: `toChatRoom`, `toChatMessage` — dane poprawne i błędne | jednostkowy |
| 12 | Widok pokoju: bąbelki własne po prawej, cudze po lewej, pusty stan, stan błędu | komponentowy |
| 13 | Wysyłka w trybie offline pokazuje stan „w kolejce" | komponentowy |

## 13. Ryzyka

| Ryzyko | Skutek | Mitygacja |
| --- | --- | --- |
| **Składnia `.some()` w regułach PocketBase 0.40.5** (zagnieżdżone relacje) | reguły milcząco odrzucą → brak czatu | test integracyjny **przed** wdrożeniem; plan B: duplikacja `pilgrimage`/`group` w `chat_messages` (reguła 1 poziom niżej) |
| Reguła jest filtrem, nie kodem | literówka = cichy wyciek | każda reguła ma test pozytywny **i** negatywny (§ 12) |
| `author_name` jako migawka | zmiana imienia nie zmienia starych wiadomości | akceptowalne (jak nazwa pokoju) |
| Kolejka push z treścią wiadomości | dane osobowe w kolejce | retencja 24 h, kasowanie po wysyłce, wpis w `rodo.md` |
| Cache wiadomości w IndexedDB | dane osobowe na urządzeniu | TTL 7 dni, limit 50/pokój, czyszczenie przy wylogowaniu, jawny wyjątek w ADR-0048 |
| Bundle | +~8–12 kB gzip (widok + klient SSE) | budżet 250 kB — sprawdzić `scripts/check-bundle-size.mjs` |

## 14. Kolejność wdrożenia (gałąź `feat/chat-pielgrzymka`)

1. **ADR-0048** + indeks + `model-danych.md` (model najpierw — AGENTS.md § 10.1).
2. Migracja kolekcji i reguł + backfill pokojów + hook `chatRooms.pb.js`.
3. `packages/shared`: stałe, typy, mapery, walidacja (TDD).
4. `packages/api-client`: `chatRepo`, klient SSE, `WriteKind`, cache IndexedDB (TDD).
5. Hook `chatMessages.pb.js` + push (worker per odbiorca).
6. `apps/web/src/features/chat`: lista rozmów, wątek, composer, zakładka, trasy, i18n (TDD).
7. Testy integracyjne reguł (pozytywne i negatywne) + E2E jednego scenariusza czatu.
8. `npm run lint && npm run typecheck && npm run test && npm run build` — wszystkie zielone.
9. Dowód w raporcie: polecenia + wynik.

**Gałąź od `master`. Bez `git push` — decyzja właściciela (AGENTS.md § 3).**
