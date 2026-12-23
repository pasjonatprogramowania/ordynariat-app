# ADR-0060: Szyfrowanie end-to-end wiadomości czatu

- **Status:** Zatwierdzony (decyzje produktowe potwierdzone przez właściciela w rozmowie, 2026-12-04)
- **Data:** 2026-12-04
- **Decydenci:** właściciel produktu — wgląd moderacyjny przez członkostwo admina w pokoju; odzysk kopią klucza chronioną frazą; zakres „tekst najpierw"; stare wiadomości oznaczone „sprzed szyfrowania"
- **Dotyczy:** issue #349, `apps/api/migrations/`, `apps/api/hooks/chatMessages.pb.js`, `packages/shared/src/crypto/`, `packages/api-client`, `apps/web/src/stores/chat.ts`, `apps/admin/src/stores/chat.ts`, `packages/ui/src/components/chat/`
- **Zmienia:** [ADR-0048](0048-czat-pielgrzymki.md) — usuwa konsekwencję „Brak E2E: administrator serwera ma dostęp do treści" dla wiadomości tekstowych; pozostałe ustalenia ADR-0048 bez zmian.
- **Powiązane:** [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (RODO), [ADR-0012](0012-powiadomienia-push.md) (push), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md) (kolejka), issue #350 (niezmienność wiadomości)

> **Uzupełnienie (2026-12-22):** odzysk kluczy rozbudowuje [ADR-0120](0120-odzysk-kluczy-e2e-i-parowanie-qr.md) (passkey PRF, auto-odzysk po świeżym OTP, parowanie urządzeń kodem QR). Punkt 7 poniżej (kod 20 znaków) pozostaje w mocy jako warstwa awaryjna. Status tego ADR-a się nie zmienia.

## Kontekst

Treść wiadomości (`chat_messages.body`) leży w bazie jawnie. Wyciek `pb_data`, backupu albo dostęp superużytkownika PocketBase ujawnia wszystkie rozmowy, w tym DM. Push wysyła fragment treści do dostawcy spoza naszej infrastruktury, a kolejka offline trzyma jawny tekst w IndexedDB. Użytkownicy mają 30–70 lat, logują się kodem OTP z e-maila (bez haseł) i pracują offline-first.

## Decyzja

**Przyjmujemy szyfrowanie end-to-end treści wiadomości tekstowych na samym WebCrypto (`crypto.subtle`), bez nowej zależności npm i bez własnych prymitywów.** Serwer przechowuje wyłącznie szyfrogram; odszyfrować go mogą członkowie pokoju na swoich urządzeniach.

### Model zagrożeń

| Przeciwnik | Czyta treść? |
| --- | --- |
| Kopia `pb_data`/backupu, operator, superuser PocketBase, logi | **Nie** |
| Dostawca push (FCM/WebPush) | **Nie** (payload bez treści) |
| Admin/opiekun/superadmin spoza pokoju (bez klucza) | **Nie** — przez API widzi szyfrogram |
| Były członek (usunięty z pokoju) | **Nie** dla wiadomości po rotacji klucza; historię sprzed usunięcia mógł już odszyfrować |
| Członek pokoju | Tak (z założenia) |
| Złośliwy serwer aktywnie podmieniający klucze publiczne | **Poza zakresem** (brak weryfikacji odcisków; do MLS/Signal-podobnych rozwiązań) |

### Protokół

1. **Tożsamość:** para ECDH P-256 na użytkownika. Klucz publiczny (surowy, base64) w `chat_user_keys`. Klucz prywatny w IndexedDB jako `CryptoKey` **non-extractable**; nigdy w `localStorage`, logach ani telemetrii.
2. **Klucz pokoju:** AES-256-GCM, losowy, generowany przez pierwszego członka otwierającego pokój. Wersjonowany (`key_version`, od 1).
3. **Opakowanie klucza** dla każdego członka (ECIES): efemeryczna para ECDH P-256 → `deriveBits(256)` → HKDF-SHA256 (`info = "ordynariat-chat-wrap-v1|<room>|<version>"`) → AES-256-GCM szyfruje surowy klucz pokoju. Wynik `ephPub(65) ‖ iv(12) ‖ ct` w base64 trafia do `chat_room_keys.wrapped_key`.
4. **Wiadomość:** AES-256-GCM, losowy `iv` 96 bit, AAD = `"ordynariat-chat-msg-v1|<room>|<key_version>|<author>"`. AAD wiąże szyfrogram z pokojem, wersją klucza i autorem: serwer nie przeniesie wiadomości do innego pokoju ani nie przypisze jej komu innemu. Plaintext to JSON `{"v":1,"t":"<tekst>"}` (miejsce na rozszerzenia).
5. **Dystrybucja kluczy (bez zaufanego serwera):** członek z kluczem, widząc członka bez opakowanej kopii (nowy lub po zalogowaniu na nowym urządzeniu po opublikowaniu klucza publicznego), opakowuje mu klucz bieżącej wersji. Pierwszy zapis wersji (`epoch_root = true`) jest chroniony **unikalnym indeksem częściowym** w bazie — dokładnie jedna osoba tworzy dany epoch; kolejni zapisujący muszą sami posiadać kopię tej wersji (waliduje hook). Opakowanie nie jest uwierzytelnione (hook nie widzi zawartości `wrapped_key`), więc członek mógłby wstawić innemu członkowi nierozpakowywalną kopię i zająć jego miejsce w unikalnym indeksie. Klient, który nie potrafi rozpakować własnej kopii dowolnej wersji (`unwrap_failed` przy wejściu do pokoju, dystrybucji lub odszyfrowaniu historii), usuwa swój wiersz (reguła `deleteRule` własnego rekordu), a dystrybutor opakowuje klucz od nowa. Nie usuwa go, gdy klucz publiczny na serwerze różni się od lokalnego (reset tożsamości na innym urządzeniu): wtedy kopia jest poprawna, tylko dla nowej tożsamości. Złośliwy członek może to jednak powtarzać (utrudnienie dostępu, nie wyciek treści: członek pokoju czyta treść z założenia); zapisane w konsekwencjach.
6. **Rotacja:** gdy członek z kluczem wykryje, że posiadacz klucza bieżącej wersji nie jest już członkiem pokoju (lista członków z istniejącej reguły dostępu/`chat_directory`), tworzy wersję `n+1` i opakowuje ją aktualnym członkom. Wiadomości po rotacji używają nowej wersji; stare pozostają czytelne dla tych, którzy mają starą wersję. **Serwer przyjmuje nowe wiadomości wyłącznie pod bieżącą wersją** (największa wersja klucza pokoju): stara wersja jest znana byłemu członkowi, więc wiadomość pod nią byłaby dla niego czytelna z szyfrogramu. Klient szyfruje pod wersją z ostatniej synchronizacji z serwerem i nie szyfruje wcale, dopóki nie ma klucza tej wersji (stan „czekam na klucz"). Wiadomość napisana offline przed rotacją i wysłana po niej zostanie odrzucona (400), a kolejka oznaczy ją jako `failed` z komunikatem serwera.
7. **Odzysk po utracie urządzenia:** klucz prywatny zaszyfrowany **frazą odzyskiwania** (PBKDF2-SHA256, 600 000 iteracji, sól 16 B → AES-256-GCM) jako nieczytelny blob w `chat_key_backups` (reguła: tylko właściciel). Nowe urządzenie: logowanie OTP + fraza → odtworzenie klucza prywatnego i całej historii. **Utrata frazy = nieodwracalna utrata historii** (świadoma decyzja; serwer nie ma jak odzyskać). Kod powstaje w aplikacji (`XXXXX-XXXXX-XXXXX-XXXXX`, 20 znaków bez znaków niejednoznacznych, 100 bitów entropii, do zapisania na kartce) i nie jest wysyłany. Przy odzysku kod jest sprowadzany do postaci kanonicznej (bez separatorów, wielkie litery), więc kod przepisany z kartki bez myślników albo małymi literami działa tak samo.
8. **Moderacja:** admin pielgrzymki (i opiekun grupy) jest **członkiem pokoju z własnym kluczem** — dostaje opakowany klucz w pokojach pielgrzymki/grupy. DM-y: tylko dwóch uczestników. Superadmin bez członkostwa nie czyta treści.
9. **Push:** payload bez treści („Nowa wiadomość w <pokój>"); `chat_push_outbox.body` nie zawiera fragmentu wiadomości.
10. **Kolejka offline:** do IndexedDB (`chat.message.send`) trafia już szyfrogram + `iv` + `key_version`, nie tekst. Szyfrowanie lokalne, działa bez sieci, jeśli klucz pokoju jest w IndexedDB.
11. **Cache wiadomości w IndexedDB** (ADR-0048 pkt 7): zapisywany szyfrogram, nie jawny tekst; odszyfrowanie przy odczycie.

### Serwer (PocketBase)

- `chat_user_keys` (`user` unikalny, `public_key`): odczyt dla zalogowanych (klucz publiczny nie jest sekretem), zapis tylko własnego.
- `chat_key_backups` (`user` unikalny, `blob`): tylko właściciel.
- `chat_room_keys` (`room`, `user`, `key_version`, `wrapped_key`, `created_by`, `epoch_root`): odczyt tylko własnych wierszy; zapis przez hook (twórca jest członkiem pokoju, adresat jest członkiem pokoju, twórca ma kopię tej wersji albo jest pierwszym zapisującym). Unikalny indeks `(room, user, key_version)`.
- `chat_messages`: nowe pola `ciphertext`, `iv`, `key_version`. Wiadomość typu `text` **musi** mieć szyfrogram, a `body` pusty (hook odrzuca jawny tekst — stare klienty z cache PWA dostają jasny komunikat „Zaktualizuj aplikację"). Wiadomości sprzed wdrożenia (`key_version = 0`) zostają jawne i są w UI oznaczone „Sprzed szyfrowania". Wiadomości systemowe tworzone przez serwer (obecność, ogłoszenia) pozostają jawne — to nie treść rozmów użytkowników.
- Hook nie parsuje już treści: `link_urls` puste (linki wykrywa klient po odszyfrowaniu), `reply_preview` pusty dla zaszyfrowanego rodzica (klient uzupełnia lokalnie), `mentions` to jawne identyfikatory użytkowników podane przez nadawcę (potrzebne do powiadomień — **świadomy wyciek metadanych**).

### Zakres tej decyzji

**W zakresie:** treść wiadomości tekstowych i podpisów, klucze, rotacja, odzysk, push, kolejka offline, cache.

**Poza zakresem (osobne zadania):**
- **Załączniki** (do 200 MB) pozostają jawne w `pb_data` — szyfrowanie strumieniowe plików to osobne zadanie [PLANOWANE]; do tego czasu UI nie obiecuje szyfrowania plików.
- Ankiety (`chat_polls`), reakcje, przypięcia — jawne. Treść przypięcia podaje użytkownik i jest jawna z założenia (formularz nie wstawia odszyfrowanej treści zaszyfrowanej wiadomości); przypięcie zaszyfrowanej wiadomości bez podanej treści dostaje podgląd „Wiadomość zaszyfrowana", bo serwer nie zna tekstu.
- Metadane (kto, w którym pokoju, kiedy, rozmiar, `mentions`) widoczne dla serwera — świadome ograniczenie.
- Niezmienność i łańcuch skrótów (#350): skróty mają być liczone po szyfrogramie.
- Szyfrowanie historii sprzed wdrożenia (wymagałoby kluczy pokoi na serwerze, co łamie model E2E).

## Konsekwencje

### Pozytywne
- Wyciek bazy/backupu/push nie ujawnia treści rozmów; superuser PocketBase nie czyta DM.
- Zero nowych zależności; wyłącznie standardowe WebCrypto, testowane wektorami i testami właściwości.
- Powiązanie AAD z pokojem/wersją/autorem zamyka ataki na przenoszenie szyfrogramów.

### Negatywne / koszty
- Utrata frazy odzyskiwania i urządzenia = utrata historii; wymaga zrozumiałego UX dla osób 30–70 lat.
- Serwer nie wyszuka, nie zindeksuje i nie wyświetli podglądu treści (push, `reply_preview`, wyszukiwanie tylko lokalne).
- Nowy członek widzi historię dopiero po otrzymaniu opakowanego klucza od aktywnego członka (online); starsze wersje klucza też trzeba mu przekazać — dystrybucja obejmuje wszystkie wersje, które posiada dystrybutor.
- Model bez weryfikacji odcisków kluczy: złośliwy serwer mógłby podmienić klucz publiczny (poza modelem zagrożeń, zapisane jako ograniczenie).
- Wylogowanie nie usuwa lokalnych kluczy (klucz prywatny jest `non-extractable` w IndexedDB, magazyn kluczowany identyfikatorem użytkownika): inaczej każde logowanie wymagałoby kodu odzyskiwania. Odszyfrowanie nadal wymaga szyfrogramów z serwera, czyli ważnej sesji. Na współdzielonym telefonie pozostaje to ryzyko rezydualne; magazyn czyści tylko reset tożsamości [PLANOWANE: czyszczenie przy usunięciu konta].
- Złośliwy członek pokoju może wielokrotnie wstawiać innym członkom nierozpakowywalne kopie klucza i w ten sposób utrudniać im dostęp do pokoju (samonaprawa klienta tylko to opóźnia). Nie ujawnia to treści; ograniczenie dostępności wymaga moderacji (usunięcie członka z pokoju).
- Wiadomość napisana offline przed rotacją klucza i wysłana po niej jest odrzucana jako nieaktualna; użytkownik musi napisać ją ponownie.
- Pokoje po rotacji: dystrybucja jest klientem, więc rotacja następuje przy pierwszym otwarciu pokoju przez członka z kluczem, nie natychmiast.

### Neutralne
- Pole `body` zostaje (dla wiadomości systemowych i starszych); nowe wiadomości tekstowe mają `body = ""`.
- Rejestr RODO (`docs/architecture/rodo.md`): treść rozmów u administratora jest nieczytelna; eksport art. 15/20 po stronie klienta (odszyfrowanie lokalne) — do dopisania w eksporcie.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| libsodium / Olm / MLS (OpenMLS) | Nowa zależność (WASM, rozmiar bundla > budżetu 250 kB gzip, AGENTS.md §7), złożona integracja z PocketBase; WebCrypto wystarcza dla modelu bez forward secrecy per wiadomość |
| Klucz symetryczny pokoju trzymany na serwerze | Serwer czyta treść — nie jest E2E |
| Brak odzysku | Dla pielgrzymów 30–70 lat zbyt dotkliwa utrata historii przy zmianie telefonu |
| Odzysk przez zatwierdzenie z drugiego urządzenia | Nie działa przy utracie jedynego telefonu |
| Zaszyfrowanie historii jednorazowo | Wymaga kluczy pokojów na serwerze, łamie E2E |

## Plan wdrożenia i odwracalność

Migracja dodaje kolekcje i pola (nie usuwa danych); `down` usuwa tylko nowe kolekcje/pola. Backup przed wdrożeniem (`infra/scripts`). Przed scaleniem — przegląd kryptograficzny i test: grep `pb_data` po „TEST-E2E-123" nie znajduje ciągu.
