# Raport końcowy: Komunikacja organizatora i rozbudowa czatu v2 (ADR-0049 / E11)

**Data:** 2026-11-13  
**Gałąź:** `feat/chat-pielgrzymka`  
**Zakres:** Z-21 (`E11-01` .. `E11-12`), ADR-0049 oraz zgłoszone poprawki UX, czatu i dokumentów w PocketBase 0.40.5

## 1. Zrealizowana funkcjonalność

1. **Nawigacja pielgrzyma (`BottomNav.vue`)**
   - Kolejność dolnego paska ustawiona zgodnie z oczekiwaną kolejnością ekranów: `Plan` -> `Modlitwa` -> `Śpiewnik` -> `Mapa` -> `Czat`.
   - Wszystkie 5 zakładek utrzymuje pola dotykowe co najmniej `44 px` wysokości bez przycinania etykiet na ekranie mobilnym `390x844`.
2. **Panel komunikacji organizatora w `apps/admin`**
   - Widoki `AdminChatListView.vue` oraz `AdminChatRoomView.vue` pod trasą `/admin/komunikacja`, spięte ze sklepem `apps/admin/src/stores/chat.ts` i wspólnymi komponentami `@ordynariat/ui`.
   - Widoczność wszystkich pokojów aktywnej pielgrzymki z `adminContext` (bez dopisywania organizatora jako uczestnika grupy), automatyczne dopinanie nowo utworzonych grup przez SSE (`chat_rooms`) oraz brak importów z `apps/web`.
3. **Funkcje czatu terenowego v2 (`@ordynariat/ui`, `apps/web`, `packages/shared`, `packages/api-client`)**
   - Rozmowy 1-na-1 (`room_type = "direct"`) otwierane z bezpiecznego katalogu RODO (`/api/ordynariat/chat/directory` + `POST /api/ordynariat/chat/direct`) wyłącznie z wyświetlanym formatem `Imię N.` i rolą służbową — bez zdjęć, dat urodzin, adresów domowych, prywatnych telefonów i e-maili uczestników.
   - Wzmianki `@all` / `@wszyscy` i konkretnych uczestników, cytowanie odpowiedzi (`reply_to`) ze skokiem do źródłowej wiadomości, reakcje emoji (klik i przytrzymanie dotykowe), przypinanie ogłoszeń/przypomnień (`chat_pins`) z presetu wygasania, linkiem do mapy i eksportem `.ics`.
   - Udostępnianie historii ostatnich wiadomości w pokoju przez uprawniony personel (`POST /api/ordynariat/chat/rooms/:roomId/share-history`) z komunikatem systemowym.
   - Okno informacji o pokoju (`ChatRoomInfoDialog.vue`) z wyciszeniem powiadomień (`chat_room_prefs`) oraz oficjalnym numerem dyżurnym GSM (`tel:`, `data-testid="chat-info-call-btn"`).
4. **Poprawki UX zgłoszone w trakcie weryfikacji na żywo**
   - **Przewijanie czatu na komputerze i telefonie (`packages/ui/src/styles/quasar-surfaces.css`):** zablokowano wysokość układu `.q-layout:has(.chat-room-page)` na `100dvh` i samego elementu `.q-page.chat-room-page` (`flex: 1 1 0; height: 100%; min-height: 0; overflow: hidden`), dzięki czemu strefa `.chat-room-messages` przewija się pionowo zarówno na komputerze (`1280x800`), jak i na urządzeniach mobilnych.
   - **Usunięcie przycisku słuchawki z paska nad czatem (`packages/ui/src/components/chat/ChatRoomPanel.vue`):** usunięto element `chat-call-btn` z nagłówka `.chat-room-header` (oraz zbędną klasę `.chat-header-icon-link`), pozostawiając link `tel:` w oknie szczegółów pokoju (`ChatRoomInfoDialog.vue`).
5. **Poprawki warstwy backendowej (PocketBase 0.40.5 / Goja)**
   - **Reguły dostępu DM (`apps/api/migrations/1751006400_chat_dm_rule_id_fix.js`, `apps/api/migrations/1751006500_chat_dm_rule_pointer_fix.js`, `apps/api/hooks/lib/gdpr.js`):** w PocketBase 0.40.5 wielowartościowa relacja `dm_participants` wymaga zapisu `dm_participants.id ?= @request.auth.id`, a w silniku Goja właściwości `col.listRule` i `col.viewRule` są wskaźnikami `*string` (`typeof === 'object'`). Migracja `1751006500` konwertuje je przez `String(...)` i utrwala reguły na wszystkich 6 kolekcjach czatu (`chat_rooms`, `chat_messages`, `chat_pins`, `chat_reactions`, `chat_polls`, `chat_poll_votes`).
   - **Czyszczenie osieroconego pokoju po usunięciu grupy (`apps/api/hooks/chatRooms.pb.js`):** hook `onRecordDelete` dla kolekcji `groups` usuwa powiązany pokój `chat_rooms` po udanym usunięciu grupy.
6. **Pisanie wiadomości i załączniki w dowolnej formie z wizualnymi komponentami Quasara**
   - **Odblokowanie pisania i wysyłania po bezpośrednim wejściu / odświeżeniu pokoju (`apps/web/src/stores/chat.ts`, `apps/admin/src/stores/chat.ts`, `apps/web/src/views/ChatRoomView.vue`, `apps/admin/src/views/AdminChatRoomView.vue`):** dodano metodę `ensureRoom(roomId)`, która dociąga metadane pokoju z API (`rooms.get(roomId)`), gdy kolekcja `rooms` w sklepie nie jest jeszcze załadowana; poprawiono układ `.chat-composer` (`display: flex; align-items: flex-end; gap: 6px` w `packages/ui/src/styles/quasar-surfaces.css`).
   - **Załączniki w dowolnym formacie (`packages/ui/src/components/chat/ChatRoomPanel.vue`, `packages/shared/src/constants.ts`, `packages/api-client/src/repositories/chatRepo.ts`, `apps/api/migrations/1751006600_chat_attachments_any_file.js`):** usunięto ograniczenie `accept` na `<input type="file">`, dodano pasek oczekujących załączników (`QChip` z usuwaniem pojedynczych plików, `data-testid="chat-pending-attachments"`), obsługę przeciągania plików (`drag & drop`), wklejania ze schowka (`paste`), wysyłanie samych załączników bez tekstu lub z podpisem w jednym żądaniu `multipart/form-data`, limit czasu `API_UPLOAD_TIMEOUT_MS = 60_000` oraz banner błędów (`data-testid="chat-composer-error"`). Usunięto przestarzałą próbę konwersji wideo w przeglądarce (`fileToWebM`) z `ChatRoomView.vue`.
   - **Wizualne komponenty Quasara dla PDF, zdjęć, wideo, audio i pozostałych plików (`packages/ui/src/components/chat/ChatAttachmentList.vue`, `packages/ui/src/utils/chat.ts`):**
     - **PDF (`data-testid="chat-att-pdf"`):** karta `QCard` z ikoną PDF, nazwą pliku, przyciskami `Podgląd` (`data-testid="chat-pdf-preview-btn"` otwierający modal `QDialog` `data-testid="chat-pdf-dialog"` z wbudowanym `<iframe :src="activePdf.url">`), `Otwórz` i `Pobierz`.
     - **Zdjęcia (`data-testid="chat-att-image"`):** siatka miniatur `QCard` + `QImg` otwierająca pełnoekranowy podgląd `QDialog` (`data-testid="chat-image-dialog"`).
     - **Wideo (`data-testid="chat-att-video"`):** karta `QCard` z odtwarzaczem `<video controls playsinline preload="metadata">` oraz przyciskiem pełnego ekranu w `QDialog` (`data-testid="chat-video-dialog"`).
     - **Audio (`data-testid="chat-att-audio"`):** odtwarzacz Quasara (`QCard` + przycisk Play/Pause `QBtn` `data-testid="chat-audio-toggle"` + suwak osi czasu `QSlider` + czas `mm:ss / mm:ss` + pobieranie).
     - **Pozostałe pliki (`data-testid="chat-att-file"`):** karta `QCard` ze znacznikiem rozszerzenia `QBadge` (`GPX`, `DOCX`, `ZIP`, `TXT` itd.), nazwą pliku i przyciskiem pobierania (`data-testid="chat-file-download-btn"`).
   - **Nagłówki bezpieczeństwa dla podglądu PDF i multimediów (`scripts/csp.mjs`, `infra/caddy/Caddyfile`):** rozszerzono `media-src 'self' blob:`, `frame-src 'self'` oraz regułę `@documents` w Caddy (`X-Frame-Options: SAMEORIGIN` i `frame-ancestors 'self'` dla `/api/files/chat_messages/*` oraz `/api/files/pilgrimage_documents/*`).
7. **Układ kompozytora w jednym wierszu, wysyłka klawiszem Enter oraz odpowiadanie gestem i przyciskiem `3 kropek` (`E11-11`)**
   - **Kompozytor w jednym wierszu (`packages/ui/src/components/chat/ChatRoomPanel.vue`, `packages/ui/src/styles/quasar-surfaces.css`):** `<form class="chat-composer row items-center no-wrap" data-testid="chat-composer-form">` utrzymuje w jednej linii `[📎 Załącz] [📊 Ankieta] [Pole tekstowe] [➤ Wyślij]` bez zawijania przycisków pod pole tekstowe (`flex-wrap: nowrap; flex: 1 1 0%; min-width: 0`).
   - **Wysyłanie klawiszem Enter na komputerze i telefonie (`ChatRoomPanel.vue`):** na komputerze `Enter` bez `Shift` (`@keydown="onComposerKeydown"`) wysyła wiadomość (`Shift+Enter` wstawia nową linię), a na klawiaturze ekranowej telefonu `enterkeyhint="send"`, `:input-attrs="{ enterkeyhint: 'send' }"`, `@beforeinput="onComposerBeforeInput"` (`insertLineBreak` / `insertParagraph`) oraz `@submit.prevent="handleSend"` wysyłają wiadomość od razu po dotknięciu klawisza `Enter` / `Wyślij`.
   - **Odpowiadanie na wiadomości (`ChatRoomPanel.vue`):**
     - **Mobile:** przesunięcie dymku wiadomości w prawo (`deltaX >= 48 px` przy `|deltaY| <= 36 px`) lub przytrzymanie palcem (`450 ms`) włącza odpowiadanie (`replyTarget`) / pasek opcji.
     - **Desktop:** najechanie kursorem na wiadomość odsłania przycisk `3 kropek` (`icon="mdi-dots-vertical"`, `data-testid="chat-msg-more-btn"`), którego kliknięcie otwiera pasek opcji z przyciskiem `Odpowiedz` (`data-testid="reaction-reply-btn"`).
8. **Wieloformatowe dokumenty pielgrzymki (`docx`, `doc`, zdjęcia, nagrania, linki) (`E11-12`)**
   - **Migracja PocketBase (`apps/api/migrations/1751006700_documents_media_and_recordings.js`):** rozszerzono pole `pilgrimage_documents.file` (`mimeTypes = []`, `maxSize = 50 MB`).
   - **Formularz organizatora (`apps/admin/src/components/content/MediaLinksEditor.vue`, `apps/admin/src/components/content/DocumentFormDialog.vue`):** rozszerzono dozwolone formaty o `.pdf`, `.doc`, `.docx`, `.odt`, `.rtf`, `.txt`, `.csv`, `.xls`, `.xlsx`, `.ppt`, `.pptx`, obrazy (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`, `.bmp`, `.avif`, `.heic`, `.heif`, `image/*`) i nagrania (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.flac`, `.mp4`, `.webm`, `.mov`, `.m4v`, `audio/*`, `video/*`) do `50 MB` (nadal odrzucając pliki wykonywalne `.exe`) oraz dodano pole linku zewnętrznego `fileUrl` (`data-testid="admin-document-file-url"`).
   - **Widok pielgrzyma (`apps/web/src/views/DocumentsView.vue`):** dodano wizualny podgląd miniatur zdjęć (`data-testid="document-image-thumb"`), odtwarzacz audio (`data-testid="document-audio-player"`), odtwarzacz wideo (`data-testid="document-video-player"`), przycisk otwarcia linku zewnętrznego (`data-testid="document-open-link"`) oraz pobieranie dokumentów (`docx`, `doc`, `pdf` itd.).

## 2. Konfiguracja Antigravity (`Tool Execution Policy`)

Antigravity przechowuje ustawienie polityki wykonywania narzędzi w wewnętrznym stanie aplikacji (bazie ustawień IDE), a nie w jawnym pliku JSON nadpisywalnym bezpiecznie z poziomu skryptu w repozytorium. Aby włączyć tryb bez każdorazowego zatwierdzania poleceń, należy zmienić ustawienie ręcznie w interfejsie IDE:

- **Settings -> Agent / Tool Execution Policy -> `Always Proceed` (`always-proceed`)**.

## 3. Weryfikacja po ostatnich zmianach

Wszystkie poniższe polecenia zostały uruchomione bezpośrednio na aktualnym stanie plików, kontenerów Dockera i bazy:

| Obszar | Polecenie | Wynik zaobserwowany |
| --- | --- | --- |
| Docker Compose (build Linux + uruchomienie) | `npm run docker:up` | Kod wyjścia `0`; zbudowano obrazy `ordynariat-web:local`, `ordynariat-admin:local`, `ordynariat-api:local`, `ordynariat-push-worker:local`; kontenery `ordynariat-api-1`, `ordynariat-web-1`, `ordynariat-admin-1`, `ordynariat-push-worker-1`, `ordynariat-caddy-1` działają (`Healthy` / `Running`). |
| Playwright E2E (`chat-v2` + `documents`) | `npx playwright test tests/e2e/documents.spec.ts tests/e2e/chat-v2.spec.ts --project=chromium --workers=1 --reporter=list` | `7 passed (15.8s)` (`0` błędów; w tym kompozytor w jednej linii, wysyłka klawiszem `Enter`, odpowiedź przez `3 kropki`, załączniki wieloformatowe oraz dokumenty `DOCX`/`PNG`/`MP3`/`MP4`/linki). |
| Testy integracyjne PocketBase 0.40.5 | `node --test tests/integration/chat.test.mjs` | `tests 2, pass 2, fail 0` (w tym izolacja DM, załączniki czatu oraz upload wieloformatowych dokumentów `.docx`, `.png`, `.mp3` z `file_url` do `pilgrimage_documents`). |
| Testy jednostkowe zmienionych modułów (Vitest) | `npx vitest run packages/ui/src/components/chat/ChatPanels.test.ts apps/admin/src/components/content/__tests__/attachments.spec.ts apps/web/src/views/__tests__/DocumentsView.spec.ts` | `Test Files 3 passed (3), Tests 29 passed (29)`. |
| Kontrola kompatybilności migracji | `npm run check:migration-compat` | `OK: brak naruszeń kompatybilności (40 plików migracji).` |
| Walidacja backlogu | `npm run backlog:validate` | `epików: 11, zadań: 138, błędów: 0, ostrzeżeń: 0. Struktura backlogu poprawna.` |
| TypeScript, Lint, Prettier, Docs | `npm run typecheck && npm run lint && npm run docs:check && npm run format:check` | `typecheck` dla 5 workspace'ów: `0` błędów; `eslint .`: `0` błędów (`3` wcześniejsze ostrzeżenia w `appTitle.spec.ts`); `docs:check`: `0` błędów; `prettier --check .`: bez uwag. |

### Znane ograniczenia środowiska hosta (Windows)

- Na hoście Windows binarny proces `dart.exe` z paczki `sass-embedded` kończy się kodem `-1073741502`, co blokuje lokalny build Vite oraz test `apps/web/src/app/__tests__/bootstrapWebView.spec.ts` uruchomione bezpośrednio na hoście Windows.
- Pełne buildy produkcyjne obu aplikacji (`@ordynariat/web` i `@ordynariat/admin`) przechodzą bez błędów w środowisku Linux kontenerów Docker Compose (`npm run docker:up`).
