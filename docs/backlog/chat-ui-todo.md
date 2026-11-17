# TODO: UI czatu i aktualności (audyt 2026-11-16)

Zgłoszenia użytkownika z sesji audytu. Realizacja sukcesywna, po każdym punkcie
dowód: bramki (`lint`, `typecheck`, `test`, `build`) + weryfikacja na żywo.

## Weryfikacja funkcjonalna 2026-11-17 (nie tylko „testy zielone")

Znalezione i naprawione REALNE błędy (testy przechodziły mimo nich):

- [x] **W-1 Admin: ogłoszenie z czatu było no-op** — `AdminChatRoomView` miał
      `@create-announcement="() => {}"`. Test `ChatRoomNews.spec.ts` (web)
      przechodził, bo dotyczył tylko widoku pielgrzyma. Poprawka: handler
      `handleCreateAnnouncement` zapisuje aktualność (`adminRepos.news.create`)
      i wysyła wiadomość (`chat.sendText`). Nowy test w `AdminChatViews.spec.ts`
      aseruje oba wywołania i payload. Dowód live (Chrome + network):
      `POST /api/collections/news/records [200]` i
      `POST /api/collections/chat_messages/records [200]`; pielgrzym widzi
      „Ogłoszenie live" w Aktualnościach.
- [x] **W-2 Sprawdzanie obecności: katalog pokazywał sztab bez `participants`**
      — `attendancePeople` filtrował tylko po `room.group`, więc opiekun widział
      kadrę (4 osoby `isStaff: true`) bez rekordów uczestnika. Zaznaczenie ich
      dawało `400 no_valid_users` (potwierdzone live). Poprawka: filtr
      `!entry.isStaff` w `ChatRoomPanel.vue`; test w `ChatPanels.test.ts` teraz
      aseruje uczestnika TAK, sztab i obcą grupę NIE. Dowód live: kandydaci
      z UI → `POST /attendance [200]`, 1 wpis.
- [x] **W-3 Luka w teście** — `ChatPanels.test.ts` oczekiwał sztab (Annę) na
      liście obecności. Test „przechodził", choć funkcja nie mogła działać.
      Poprawiony fixture i asercje zgodne z regułą backendu.
- [x] **W-4 Store admina: stary katalog po dopisaniu do grupy** — po `addGroupMembers` odświeżany był tylko pokój i wiadomości; `groupId`
      w katalogu zostawał nieaktualny, więc dodana osoba wciąż pokazywała się
      jako kandydat. Poprawka: w `apps/admin/src/stores/chat.ts` wołanie
      `loadDirectory()` i `loadAttendance(roomId)` po udanym zapisie.
- [x] **W-5 Konflikt portu w testach integracyjnych** — 3 testy
      (`ical-feed`, `pilgrimage-scope`, `rate-limit-ip`) startowały własny PB na
      porcie 8099 zajętym przez zewnętrzną usługę (`listen tcp ... bind`).
      Błąd „serwer PB zakończył się przedwcześnie" nie miał związku z funkcjami.
      Zmiana portu na 8111: `node --test` 17/17 PASS.
- [x] **W-6 Regresja ADR-0053: superuser dostawał 403 w `/chat/rooms`** —
      hook sprawdzał `auth.get('is_superadmin') === true`, co w JSVM PB 0.40
      dla `_superusers` nie działa. Skutek: fixture testu `api-examples`
      „pomijał się" zamiast weryfikować 71 przykładów z dokumentacji.
      Poprawka: `e.hasSuperuserAuth()` (wzorzec z `chatPins.pb.js`), test
      regresji SU w `chat-group-room.test.mjs` (1/1 PASS), sonda live
      `POST /chat/rooms` dla SU → 200.
- [x] **W-7 Flaky `optimistic-concurrency`** — test aseruował, że `updated`
      zawsze się zmieni po PATCH; PB nie przesuwa znacznika przy zapisie w tej
      samej milisekundzie. Poprawka: asercja na faktyczną zmianę `phone`
      (istota testu), `node --test` 4/4 PASS. Brak zmiany w logice CAS.

Pozostałe zweryfikowane na żywo (Chrome/CDP, kontenery z przebudowanym kodem):
T-1 pasek wyśrodkowany z opisami, T-2 `scale(1.06)`+`brightness(1.08)` na
aktywnym dymku, T-3 `border-radius: 14px`, T-6 media 5×150×150 lazy/async,
T-7 pliki 5 miniaturek obrazów, T-11 `padding: 0 6px` na sliderze audio,
ADR-0053: `POST /chat/groups [200]` → `POST /chat/rooms [200]` → przekierowanie.

## Status bramek po poprawkach

`ci:lint`, `typecheck`, `ci:build` (171,6/250 kB), `docs:check`,
`backlog:validate` — zielone; vitest 1508 + 94 + 284 — zielone.
Integracja (prawdziwy PB): 247/249 → po poprawkach W-5/W-6/W-7 pełny
przebieg finalny; testy punktowe: chat-group-room 1/1, optimistic 4/4,
ical/pilgrimage/rate-limit 17/17, api-examples znów się wykonuje (SU 200).
CI PR #328: Gitleaks PASS (allowlistę fikcyjnego hasła), Bramki repo PASS,
Licencje PASS, Trivy PASS; reszta w toku.

Znany limit: `api-examples` w pełnym `run-all` pomija się z
`check_create_failed` (współdzielony serwer 8091 i stan testów), ale ten sam
test uruchomiony samodzielnie przechodzi 1/1 — brak wpływu na funkcje
produkcyjne (wszystkie endpointy zweryfikowane też live).

## Zadania

- [x] **T-1 Pasek akcji wiadomości** — opisy słowne pod ikonami (Odpowiedz /
      Kopiuj / Przypnij / Opublikuj / Zamknij), wyśrodkowany rząd kolumn
      `ChatMessageActionsBar.vue`; usunięto nagłówek z treścią wiadomości.
      Dowód: test `ChatRoomPanel.news.test.ts`, live `justify-content: center`.
- [x] **T-2 Aktywna wiadomość** — `scale(1.06)` + `brightness(1.08)` + ring
      2 px w `.chat-msg-row--active .chat-msg-bubble`. Dowód: live CSS.
- [x] **T-3 Zielony pasek przy dymku** — `border-radius: 14px` na
      `.chat-reply-quote` (identyczny jak dymek). Dowód: live 14px.
- [x] **T-4 Tworzenie sprawdzenia obecności w grupie** — przyczyna: dialog
      pokazywał cały katalog pielgrzymki, backend filtruje po grupie
      (`no_valid_users`). Poprawka: `attendancePeople` w `ChatRoomPanel.vue`
      filtruje kandydatów po `room.group`, pusty stan w dialogu. Dowód:
      test `ChatPanels.test.ts` + `node --test tests/integration/chat-group-room.test.mjs` (1/1).
- [x] **T-5 Ikona w boxie obecności (dark mode)** — `color: var(--q-text)` na
      ikonie nagłówka `ChatAttendanceCard.vue`.
- [x] **T-6 Media: zdjęcia w kwadracie** — zakładka Media renderuje
      `layout="grid"` (`chat-media-grid`, kafelki `aspect-ratio: 1`, `cover`).
      Dowód: live 5 kafli, brak albumu/test "Pliki"; test `ChatPanels.test.ts`.
- [x] **T-7 Pliki: podgląd obrazów** — `.webp`/`.jpg` w zakładce Pliki
      renderują się jako `chat-att-image` z lightboxem, nie jako karty PDF.
      Dowód: live 5 kart obrazów obok 5 PDF.
- [x] **T-8 Pobieranie obrazów: WebP → PNG** — `downloadImageAsPng()` w
      `packages/ui/src/utils/image.ts`, przycisk pobierania w lightboxie;
      storage bez zmian (WebP).
- [x] **T-9 Lazy loading zdjęć** — `loading="lazy"` + `decoding="async"` na
      miniaturach w mediach, plikach i albumach. Dowód: live atrybuty.
- [x] **T-10 Rozmiar dymków** — `max-width: 310px`, `padding: 4px 8px 3px`,
      album 224 px, miniatury 160 px; czcionka bez zmian. Dowód: live CSS.
- [x] **T-11 Kropka suwaka audio** — `padding: 0 6px` na `.chat-att-audio
      .q-slider`. Dowód: live.
- [x] **T-12 Aktualności: „Zobacz w całości"** — ikona bez opisu
      (`aria-label`), w prawym dolnym rogu karty (`row justify-end`).
      Dowód: live `aria-label`, pusty label, `justify-content: flex-end`.
- [x] **T-13 Ogłoszenia jak aktualności** — ten sam formularz (tytuł + treść)
      w `ChatPublishNewsDialog` (`mode="announcement"`); zapis tworzy wpis
      Aktualności + wiadomość w pokoju. Dowód: testy
      `ChatRoomPanel.news.test.ts`, `ChatRoomNews.spec.ts`.
- [x] **T-14 Mobile: podglądy plików w „Pliki"** — stałe 160×160 px
      (`chat-att-image-thumb`), niezależne od szerokości. Dowód: live 160×160.
- [x] **T-15 Lint MapView** — brak ostrzeżeń `vue/attributes-order`
      (`npm run ci:lint`: 0 problemów); pierwotna kolejność `v-model` przed
      `type` jest zgodna z regułą.

## Dodatkowe zadania (2026-11-16/17)

- [x] **ADR-0053 / API: opiekun grupy zarządza podgrupami** —
      `POST /api/ordynariat/chat/groups` (nowa podgrupa),
      `POST /api/ordynariat/chat/rooms/{id}/members` (dopisywanie osób
      z całej pielgrzymki), `groups.created_by` rozszerza sztab czatu
      (opiekun swojej grupy lub twórca). Repo w `api-client`, store admina,
      UI: pole „Nazwa nowej podgrupy" i „Dodaj osoby do grupy".
      Dowód: integracja 1/1 na żywym stosie, testy UI 28/28, live: utworzenie
      podgrupy → przekierowanie do czatu, dialog z 56 kandydatami.
