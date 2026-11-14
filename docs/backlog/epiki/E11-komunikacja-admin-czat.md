# E11 - Panel komunikacji organizatora oraz rozszerzenia czatu pielgrzymów

> **Status: LEGACY (ADR-0050)** — funkcja testowa, zamrożona; nie rozwijać, możliwa do usunięcia w całości.

- **Cel epiku:** dostarczyć organizatorowi identyczny interfejs komunikacji jak pielgrzymowi w obrębie aktywnej pielgrzymki (z automatycznym dostępem do wszystkich grup) oraz wyposażyć czat w funkcje terenowe przydatne pielgrzymom (rozmowy 1-na-1 RODO bez profili i zdjęć, wzmianki i odpowiedzi, przypięcia/ogłoszenia/przypomnienia z terminem wygaśnięcia, udostępnianie historii, panel grupy z wyciszeniem, status dot i szybkie połączenie telefoniczne GSM) oraz ustawić Modlitewnik bezpośrednio obok Śpiewnika w dolnej nawigacji.
- **Wartość dla użytkownika:** organizator na jednym ekranie rozmawia ze wszystkimi grupami pielgrzymki na równi z uczestnikami; pielgrzym w trasie ma przypięte komunikaty z czasem ważności, kontakt do konkretnej osoby bez ujawniania wrażliwych danych, powiadomienia o wzmiankach, tryb cichy per pokój i awaryjny telefon GSM bez internetu.
- **Zależne epiki:** wymaga E1 (PocketBase i reguły dostępu), E2 (`apps/web`), E3 (`apps/admin`), E5 (push outbox), E6 (testy), E8 (RODO).
- **Definicja ukończenia epiku (DoD):**
  - [x] Migracja `1751006300_chat_v2_extensions.js` przechodzi na czystej bazie i aktualizuje istniejące dane bez utraty wiadomości.
  - [x] Wszystkie testy jednostkowe, komponentowe i integracyjne (pozytywne oraz negatywne — m.in. izolacja rozmów 1-na-1 i brak wycieku e-maili/telefonów) przechodzą na zielono.
  - [x] Panel `apps/admin` nie importuje kodu z `apps/web`; wspólne komponenty są w `@ordynariat/ui`.
  - [x] `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run docs:check` i `npm run backlog:validate` przechodzą bez błędów.
  - [x] Weryfikacja działania na żywo w Docker Compose (`/` i `/admin/`) zakończona pozytywnie.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| E11-01 | Migracja czatu v2 i reguły izolacji prywatnych DM oraz widoczności grup przez admina | — | M | `apps/api/migrations/1751006300_chat_v2_extensions.js` |
| E11-02 | Hooki serwera: bezpieczny katalog RODO DM, udostępnianie historii, przypięcia, wyciszenia i RODO | E11-01 | L | `apps/api/hooks/chatDirectory.pb.js` |
| E11-03 | Warstwa `@ordynariat/shared` i `@ordynariat/api-client`: typy, zod i repozytoria czatu v2 | E11-01 | M | `packages/shared/src/schemas/records.ts` |
| E11-04 | Wspólne komponenty czatu w `@ordynariat/ui` i spójność ikon Web/Admin | E11-03 | L | `packages/ui/src/components/chat/` |
| E11-05 | Rozmowy 1-na-1 (DM RODO), wzmianki i odpowiedzi (`@all`, `reply_to`) oraz udostępnianie historii w `apps/web` | E11-02, E11-04 | L | `apps/web/src/stores/chat.ts` |
| E11-06 | Przypinanie wiadomości, ogłoszenia i przypomnienia z wygasaniem oraz opcjonalnym punktem mapy | E11-04 | M | `packages/ui/src/components/chat/ChatPinBanner.vue` |
| E11-07 | Panel grupy/pokoju, wyciszenie powiadomień, Status Dot i połączenie GSM (`tel:`) | E11-04 | M | `packages/ui/src/components/chat/ChatRoomInfoDialog.vue` |
| E11-08 | Panel komunikacji organizatora w `apps/admin` (wszystkie grupy aktywnej pielgrzymki + SSE + odznaka) | E11-04 | L | `apps/admin/src/views/AdminChatListView.vue` |
| E11-09 | Nawigacja pielgrzyma: Modlitewnik bezpośrednio obok Śpiewnika (`BottomNav.vue`) | — | S | `apps/web/src/app/components/BottomNav.vue` |
| E11-10 | Seed czatu v2, dokumentacja architektury/ERD, testy integracyjne oraz weryfikacja w Docker i Playwright | E11-05, E11-06, E11-07, E11-08, E11-09 | M | `tests/integration/chat.test.mjs` |
| E11-11 | Jednowierszowy kompozytor czatu, wysyłanie klawiszem Enter (desktop i klawiatura ekranowa mobile) oraz odpowiadanie na wiadomości (przesunięcie w prawo / przytrzymanie na mobilce, menu 3 kropek po najechaniu na desktopie) | E11-04, E11-05 | M | `packages/ui/src/components/chat/ChatRoomPanel.vue` |
| E11-12 | Dokumenty pielgrzymki: obsługa formatów `docx`, `doc`, zdjęć (`png`, `jpg`, inne), nagrań audio/wideo oraz linków (`file_url`) | E11-04 | M | `apps/admin/src/components/content/DocumentFormDialog.vue` |

## E11-01 — Migracja czatu v2 i reguły izolacji prywatnych DM oraz widoczności grup przez admina

**Cel:** rozszerzyć schemat `chat_rooms` i `chat_messages` oraz dodać kolekcje `chat_pins` i `chat_room_prefs`, gwarantując pełną prywatność rozmów 1-na-1 (`direct`) i automatyczny dostęp admina do każdej grupy w przypisanej pielgrzymce.

**Zależy od:** —

**Pliki do zmiany:** `apps/api/migrations/1751006300_chat_v2_extensions.js`, `apps/api/migrations/expected-schema.json`.

**Testy (obowiązkowe):**
- Test pozytywny: `admin` przypisany do pielgrzymki widzi pokój ogólny oraz każdą nowo utworzoną grupę pielgrzymki; dwaj uczestnicy pokoju `direct` widzą swoje wiadomości i przypięcia.
- Test negatywny: trzeci uczestnik, `opiekun` innej grupy, `admin` oraz `superadmin` dostają puste wyniki i 403/404 przy próbie odczytu lub zapisu cudzego pokoju `direct`.

**Kryteria akceptacji:**
- [x] Migracja przechodzi na czystej i istniejącej bazie (`backfill` ustawia `room_type`).
- [x] Reguły `listRule` = `viewRule` zapobiegają wyciekom przez `expand`.

**Dowód wykonania (wymagany w PR):** wynik `npm run check:migration-compat` oraz testów reguł dostępu z `tests/integration/chat.test.mjs`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-02 — Hooki serwera: bezpieczny katalog RODO DM, udostępnianie historii, przypięcia, wyciszenia i RODO

**Cel:** udostępnić bezpieczny katalog adresatów DM bez e-maili i prywatnych telefonów, idempotentne zakładanie pokojów 1-na-1, akcję wysyłania historii po dołączeniu, walidację przypięć/ogłoszeń z czasem wygaśnięcia, filtrowanie wyciszonych odbiorców w push outbox oraz kaskadę usuwania RODO.

**Zależy od:** E11-01

**Pliki do zmiany:** `apps/api/hooks/chatDirectory.pb.js`, `apps/api/hooks/lib/chatDirectory.js`, `apps/api/hooks/chatPins.pb.js`, `apps/api/hooks/chatRoomPrefs.pb.js`, `apps/api/hooks/chatMessages.pb.js`, `apps/api/hooks/retention.pb.js`, `apps/api/hooks/lib/gdpr.js`, `apps/api/hooks/gdpr.pb.js`.

**Testy (obowiązkowe):**
- Test pozytywny: wywołanie `GET /api/ordynariat/chat/directory` zwraca `Imię N.`, grupę i oficjalny telefon służbowy; wyciszony użytkownik z `muted=true` nie trafia do `chat_push_outbox`.
- Test negatywny: niezalogowany lub uczestnik obcej pielgrzymki dostaje `403` na `/api/ordynariat/chat/directory`; odpowiedź nigdy nie zawiera pola `email` ani `phone` uczestnika; nieuprawniony uczestnik dostaje `403` przy próbie `share-history`.

**Kryteria akceptacji:**
- [x] Funkcje pomocnicze są czyste i pokryte testami w `apps/api/tests/`.
- [x] Eksport i usuwanie konta RODO obejmują `chat_pins`, `chat_room_prefs` i `direct`.

**Dowód wykonania (wymagany w PR):** wynik `node --test apps/api/tests/*.test.mjs` oraz `node --test tests/integration/chat.test.mjs`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-03 — Warstwa `@ordynariat/shared` i `@ordynariat/api-client`: typy, zod i repozytoria czatu v2

**Cel:** zdefiniować bezpieczne schematy zod, typy domenowe, stałe `COLLECTIONS`, etykiety UI oraz repozytoria `ChatPinsRepository`, `ChatRoomPrefsRepository` i `ChatDirectoryRepository` ze wsparciem dla cytowania i wzmianek.

**Zależy od:** E11-01

**Pliki do zmiany:** `packages/shared/src/constants.ts`, `packages/shared/src/schemas/records.ts`, `packages/shared/src/types/models.ts`, `packages/shared/src/mappers/index.ts`, `packages/api-client/src/repositories/chatRepo.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: mapowanie i walidacja rekordów `chat_pins`, `chat_room_prefs` oraz katalogu DM przechodzi w TDD.
- Test negatywny: uszkodzone dane z `JSON.parse` (np. niepoprawny `mentions` lub nieistniejący `kind` w `chat_pins`) są bezpiecznie odrzucane lub normalizowane bez wyjątku runtime.

**Kryteria akceptacji:**
- [x] Zero użycia `any` w typach i repozytoriach.
- [x] `packages/shared` nie ma zależności od Vue.

**Dowód wykonania (wymagany w PR):** wynik testów `packages/shared` i `packages/api-client` oraz `npm run typecheck`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-04 — Wspólne komponenty czatu w `@ordynariat/ui` i spójność ikon Web/Admin

**Cel:** przenieść komponenty listy i pokoju czatu do `@ordynariat/ui`, tak aby `apps/web` i `apps/admin` renderowały dokładnie ten sam komunikator z zachowaniem spójności ikon SVG i tokenów kolorystycznych.

**Zależy od:** E11-03

**Pliki do zmiany:** `packages/ui/src/components/chat/*`, `packages/ui/package.json`, `packages/ui/src/index.ts`, `packages/ui/src/styles/quasar-surfaces.css`, `apps/web/src/icon-set.ts`, `apps/web/src/quasar-styles.sass`.

**Testy (obowiązkowe):**
- Test pozytywny: komponenty `@ordynariat/ui` renderują listę pokojów, bąbelki wiadomości, reakcje na kliknięcie i przytrzymanie oraz ankiety; `icons.spec.ts` przechodzi.
- Test negatywny: próba użycia ikony `mdi-*` nieobecnej w `icon-set.ts` zostaje wykryta testem `icons.spec.ts` zanim trafi do produkcji; treść bez `v-html` neutralizuje znaczniki `<script>`.

**Kryteria akceptacji:**
- [x] `apps/admin` nie ma żadnych importów do `apps/web`.
- [x] Wszystkie przyciski i pola dotykowe zachowują min. `44x44 px`.

**Dowód wykonania (wymagany w PR):** wynik `npm run test -w @ordynariat/ui` oraz `apps/web/src/pwa/__tests__/icons.spec.ts`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-05 — Rozmowy 1-na-1 (DM RODO), wzmianki i odpowiedzi (`@all`, `reply_to`) oraz udostępnianie historii w `apps/web`

**Cel:** udostępnić użytkownikowi rozpoczynanie czatu 1-na-1 bez tworzenia profilu i awatara, filtrowanie listy po chipie `Wzmianki i odpowiedzi` z licznikiem `@`, cytowanie wiadomości z przewinięciem do oryginału, podpowiedzi `@all`/`@Imię` oraz wysyłkę historii czatu nowym członkom.

**Zależy od:** E11-02, E11-04

**Pliki do zmiany:** `apps/web/src/stores/chat.ts`, `apps/web/src/views/ChatListView.vue`, `apps/web/src/views/ChatRoomView.vue`, `apps/web/src/app/queue.ts`, `apps/web/src/locales/pl.json`.

**Testy (obowiązkowe):**
- Test pozytywny: wybór odbiorcy tworzy pokój `direct`; filtr `Wzmianki i odpowiedzi` zostawia tylko pokoje ze wzmianką lub odpowiedzią skierowaną do użytkownika; cytowanie wysyła `replyTo` offline/online i przewija do cytowanej wiadomości.
- Test negatywny: brak łączności blokuje jedynie upload załącznika/nowego katalogu bez zrywania UI, odrzucony wpis nie niszczy stanu kolejki ani lokalnego cache.

**Kryteria akceptacji:**
- [x] W katalogu i na kafelku rozmowy `direct` nie pojawiają się zdjęcia, adresy domowe ani e-maile.
- [x] Reakcje pojawiają się zarówno po dotknięciu/przytrzymaniu palcem na telefonie, jak i po kliknięciu desktopowym.

**Dowód wykonania (wymagany w PR):** wynik testów sklepu i widoków `apps/web`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-06 — Przypinanie wiadomości, ogłoszenia i przypomnienia z wygasaniem oraz opcjonalnym punktem mapy

**Cel:** umożliwić przypinanie ważnych wiadomości, publikowanie ogłoszeń oraz przypomnień logistycznych z wyborem ważności (`24h`, `7 dni`, `30 dni`, `bezterminowo`) i opcjonalnym wskazaniem punktu trasy z `map_points`, wyświetlanych w rozwijanym pasku pod nagłówkiem pokoju.

**Zależy od:** E11-04

**Pliki do zmiany:** `packages/ui/src/components/chat/ChatPinBanner.vue`, `packages/ui/src/components/chat/ChatAnnouncementDialog.vue`, `apps/web/src/stores/chat.ts`, `apps/admin/src/stores/chat.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: dodanie przypomnienia z wygasaniem `24h` i punktem mapy wyświetla baner „Czytaj więcej” z odnośnikiem do mapy i możliwością pobrania przypomnienia `.ics`.
- Test negatywny: wygasłe przypięcie (`expires_at < now`) jest pomijane przy wyświetlaniu aktywnego paska, a próba utworzenia przypięcia w pokoju bez członkostwa jest odrzucana błędem `403`.

**Kryteria akceptacji:**
- [x] Użytkownik widzi liczbę przypięć, rozwija pełną treść i może odpiąć swój wpis lub (jako personel) dowolny wpis grupy.
- [x] Brak jakichkolwiek pól na adres zamieszkania lub urodziny.

**Dowód wykonania (wymagany w PR):** wynik testów komponentu banera i integracji `chat_pins`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-07 — Panel grupy/pokoju, wyciszenie powiadomień, Status Dot i połączenie GSM (`tel:`)

**Cel:** wydzielić osobny panel informacji o pokoju/grupie z listą członków RODO, trwałym przełącznikiem wyciszenia powiadomień push, wskaźnikiem statusu połączenia/nieprzeczytań (Status Dot) oraz przyciskiem awaryjnego połączenie telefonicznego GSM (`tel:`) na oficjalny numer grupy lub organizatora.

**Zależy od:** E11-04

**Pliki do zmiany:** `packages/ui/src/components/chat/ChatRoomInfoDialog.vue`, `packages/ui/src/components/chat/ChatListPanel.vue`, `packages/ui/src/components/chat/ChatRoomPanel.vue`, `apps/web/src/stores/chat.ts`, `apps/admin/src/stores/chat.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: kliknięcie przełącznika `Wycisz powiadomienia` zapisuje `muted=true` w `chat_room_prefs`, a przy obecności oficjalnego numeru służbowego widoczny jest poprawny link `tel:...`.
- Test negatywny: prywatne rozmowy i pokoje bez oficjalnego numeru służbowego NIE wyświetlają numeru `tel:` uczestnika (ochrona przed błędem i wyciekiem danych prywatnych).

**Kryteria akceptacji:**
- [x] Ikony statusu i nieprzeczytania rozróżniają wiadomości zwykłe, wzmianki `@` i pokoje wyciszone.
- [x] Panel poprawnie działa w motywie jasnym i ciemnym Quasara.

**Dowód wykonania (wymagany w PR):** wynik testów panelu grupy i preferencji wyciszenia.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-08 — Panel komunikacji organizatora w `apps/admin` (wszystkie grupy aktywnej pielgrzymki + SSE + odznaka)

**Cel:** dodać do panelu organizatora sekcję `Komunikacja` (`/komunikacja` i `/komunikacja/:roomId`) o tym samym układzie i funkcjach co w `apps/web`, z automatyczną widocznością wszystkich grup aktywnie wybranej pielgrzymki (`adminContext`), zachowaniem ograniczenia dla `opiekun` z [ADR-0042](../../adr/0042-rola-opiekuna-grupy.md) oraz licznikiem nieprzeczytanych w pasku bocznym.

**Zależy od:** E11-04

**Pliki do zmiany:** `apps/admin/src/stores/chat.ts`, `apps/admin/src/views/AdminChatListView.vue`, `apps/admin/src/views/AdminChatRoomView.vue`, `apps/admin/src/router/routes.ts`, `apps/admin/src/App.vue`, `apps/admin/src/locales/pl.json`, `apps/admin/src/quasar-styles.sass`.

**Testy (obowiązkowe):**
- Test pozytywny: zalogowany `admin` lub `superadmin` widzi na żywo każdą grupę aktywnej pielgrzymki; przełączenie pielgrzymki w `ContextBar` natychmiast przeładowuje pokoje dla nowego kontekstu.
- Test negatywny: bez wybranego kontekstu pielgrzymki guard przekierowuje na `/pielgrzymki`, a `opiekun` nie widzi pokojów innych grup poza własną i pokojem ogólnym (błąd `403` / brak dostępu przy próbie wejścia przez URL).

**Kryteria akceptacji:**
- [x] Nowa grupa utworzona w panelu automatycznie pojawia się w komunikacji admina bez dopisywania uczestnika.
- [x] Brak jakichkolwiek importów z `apps/web`.

**Dowód wykonania (wymagany w PR):** wynik testów `apps/admin` (`AdminChatStore.spec.ts`, `AdminChatViews.spec.ts`, `routes.spec.ts`).

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-09 — Nawigacja pielgrzyma: Modlitewnik bezpośrednio obok Śpiewnika (`BottomNav.vue`)

**Cel:** uporządkować kolejność zakładek w dolnym pasku nawigacji aplikacji pielgrzyma, tak aby `Modlitwy` (`Modlitewnik`) znajdowały się bezpośrednio obok `Śpiewnika` (`Plan` → `Modlitwy` → `Śpiewnik` → `Mapa` → `Czat`), zgodnie z układem `NavDrawer.vue`.

**Zależy od:** —

**Pliki do zmiany:** `apps/web/src/app/components/BottomNav.vue`, `apps/web/src/app/__tests__/BottomNav.spec.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: test komponentu potwierdza sąsiedztwo zakładek `modlitwy` i `spiewnik` na indeksach sąsiednich oraz zachowanie wysokości dotykowej min. `44px`.
- Test negatywny: test odrzuca regresyjną kolejność rozdzielającą `modlitwy` i `spiewnik` inną zakładką (np. `chat`).

**Kryteria akceptacji:**
- [x] Kolejność w `BottomNav.vue` jest identyczna z `NavDrawer.vue`.
- [x] Na ekranie mobilnym `390x844` wszystkie 5 zakładek mieszczą się bez ucinania etykiet.

**Dowód wykonania (wymagany w PR):** wynik testu `apps/web/src/app/__tests__/BottomNav.spec.ts` oraz zrzut/weryfikacja w Playwright.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-10 — Seed czatu v2, dokumentacja architektury/ERD, testy integracyjne oraz weryfikacja w Docker i Playwright

**Cel:** uzupełnić dane startowe (`seed.mjs`) o przykładowe przypięcie/przypomnienie i odpowiedź ze wzmianką, zaktualizować dokumentację architektury (`model-danych.md`, `reguly-dostepu.md`, `api.md`, `rodo.md`, ERD), przejść wszystkie bramki jakości i potwierdzić działanie obu aplikacji w działającym Dockerze.

**Zależy od:** E11-05, E11-06, E11-07, E11-08, E11-09

**Pliki do zmiany:** `apps/api/seed/seed.mjs`, `docs/architecture/model-danych.md`, `docs/architecture/reguly-dostepu.md`, `docs/architecture/api.md`, `docs/architecture/rodo.md`, `tests/integration/chat.test.mjs`.

**Testy (obowiązkowe):**
- Test pozytywny: pełna ścieżka w kontenerze Docker + Playwright na `/` (`apps/web`) i `/admin/` (`apps/admin`), wraz ze sprawdzeniem ciemnego motywu.
- Test negatywny: test integracyjny odrzuca próbę podglądu cudzego pokoju `direct` i zwraca błąd `403`/`404` oraz weryfikuje brak danych wrażliwych w katalogu RODO.

**Kryteria akceptacji:**
- [x] `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run backlog:validate`, `npm run docs:check` oraz `node --test tests/integration/chat.test.mjs` są zielone.
- [x] Obie aplikacje w Docker Compose serwują nową wersję bez błędów konsoli.

**Dowód wykonania (wymagany w PR):** zapisany raport końcowy z dokładnymi komendami i fragmentami wyjścia.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-11 — Jednowierszowy kompozytor czatu, wysyłanie klawiszem Enter (desktop i klawiatura ekranowa mobile) oraz odpowiadanie na wiadomości (przesunięcie w prawo / przytrzymanie na mobilce, menu 3 kropek po najechaniu na desktopie)

**Cel:** ułożyć przyciski załącznika i ankiety po lewej stronie pola tekstowego oraz przycisk wysyłania po prawej stronie w jednym wierszu (`.chat-composer`), obsłużyć wysyłanie wiadomości klawiszem `Enter` na komputerze i przyciskiem `Enter`/`Wyślij` (`enterkeyhint="send"`) na klawiaturze ekranowej telefonu, a także umożliwić odpowiadanie na wiadomość przez przesunięcie bąbelka w prawo (`swipe-right`) lub przytrzymanie palcem na urządzeniu mobilnym oraz przez kliknięcie przycisku `3 kropek` (`⋮`, `mdi-dots-vertical`) pojawiającego się po najechaniu kursorem na wiadomość na komputerze.

**Zależy od:** E11-04, E11-05

**Pliki do zmiany:** `packages/ui/src/components/chat/ChatRoomPanel.vue`, `packages/ui/src/styles/quasar-surfaces.css`, `packages/ui/src/components/chat/ChatPanels.test.ts`, `tests/e2e/chat-v2.spec.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: wszystkie kontrolki kompozytora (`chat-attach-btn`, `chat-poll-btn`, `chat-composer-input`, `chat-send-btn`) mają wyrównany rząd poziomy; naciśnięcie `Enter` (desktop `keydown` oraz mobilne `beforeinput: insertLineBreak`/`insertParagraph` i `submit`) wysyła wiadomość; gest przesunięcia w prawo (`deltaX >= 48px`) lub przytrzymania na telefonie oraz kliknięcie `chat-msg-more-btn` (`3 kropki`) na komputerze ustawiają `chat-reply-bar` dla wybranej wiadomości.
- Test negatywny: `Shift+Enter` nie wysyła wiadomości; pionowe przewijanie listy wiadomości (`Math.abs(deltaY) > 36px`) lub przesunięcie w lewo odrzuca gest odpowiedzi i nie otwiera paska cytowania; wiadomości systemowe nie wyświetlają przycisku `3 kropek`.

**Kryteria akceptacji:**
- [x] Przyciski `Załącz` i `Ankieta` stoją po lewej stronie pola wpisywania, a przycisk `Wyślij` po prawej stronie w jednej linii.
- [x] Klawisz `Enter` na komputerze oraz przycisk `Enter`/`Wyślij` na klawiaturze ekranowej urządzenia mobilnego natychmiast wysyłają wiadomość.
- [x] Odpowiadanie działa na telefonie przez przesunięcie w prawo lub przytrzymanie palcem, a na komputerze przez przycisk `3 kropek` widoczny po najechaniu na wiadomość.

**Dowód wykonania (wymagany w PR):** wynik `npx vitest run packages/ui/src/components/chat/ChatPanels.test.ts` oraz `npx playwright test tests/e2e/chat-v2.spec.ts`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).

## E11-12 — Dokumenty pielgrzymki: obsługa formatów `docx`, `doc`, zdjęć (`png`, `jpg`, inne), nagrań audio/wideo oraz linków (`file_url`)

**Cel:** rozszerzyć moduł `Dokumenty` (`pilgrimage_documents`) w panelu organizatora i aplikacji pielgrzyma o dodawanie oraz prezentację plików `pdf`, `docx`, `doc`, `odt`, `rtf`, `txt`, `xls`, `xlsx`, `csv`, `ppt`, `pptx`, obrazów (`png`, `jpg`, `jpeg`, `webp`, `gif`, `svg`, `bmp`, `avif`), nagrań audio i wideo (`mp3`, `wav`, `ogg`, `m4a`, `aac`, `flac`, `mp4`, `webm`, `mov`) oraz linków zewnętrznych (`file_url`).

**Zależy od:** E11-04

**Pliki do zmiany:** `apps/api/migrations/1751006700_documents_media_and_recordings.js`, `apps/admin/src/components/content/MediaLinksEditor.vue`, `apps/admin/src/components/content/DocumentFormDialog.vue`, `apps/web/src/views/DocumentsView.vue`, `apps/admin/src/components/content/__tests__/attachments.spec.ts`, `apps/web/src/views/__tests__/DocumentsView.spec.ts`.

**Testy (obowiązkowe):**
- Test pozytywny: formularz `DocumentFormDialog` przyjmuje pliki `.pdf`, `.docx`, `.doc`, `.png`, `.jpg`, `.webp`, `.mp3`, `.mp4` oraz zewnętrzny link `fileUrl` (`https://...`); widok `DocumentsView` w `apps/web` wyświetla podgląd PDF/obrazu, odtwarzacz audio/wideo, akcję pobrania dla `doc`/`docx` oraz przycisk otwarcia linku.
- Test negatywny: próba załączenia pliku wykonywalnego (`.exe`) lub przekraczającego limit rozmiaru (`> 50 MB`) oraz niepoprawnego adresu URL jest odrzucana błędem walidacji.

**Kryteria akceptacji:**
- [x] Organizator może dodać do dokumentów pliki `docx`, `doc`, `png`, `jpg` i inne formaty zdjęć, nagrania audio/wideo oraz linki.
- [x] Pielgrzym w widoku `Dokumenty` widzi odpowiednią reprezentację wizualną (podgląd PDF/zdjęcia, odtwarzacz nagrania, pobranie pliku lub otwarcie linku).

**Dowód wykonania (wymagany w PR):** wynik testów `attachments.spec.ts`, `DocumentsView.spec.ts` oraz E2E `tests/e2e/documents.spec.ts`.

**ADR:** [ADR-0049](../../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md).
