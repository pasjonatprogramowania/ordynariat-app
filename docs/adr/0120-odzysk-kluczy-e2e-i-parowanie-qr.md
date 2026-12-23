# ADR-0120: Odzysk kluczy E2E (cztery warstwy) i parowanie urządzeń kodem QR

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** właściciel produktu (kierunek: odzysk bez utraty historii dla osób 30–70 lat z jednym telefonem i logowaniem OTP); szczegóły kryptograficzne: agent, do akceptacji w PR
- **Dotyczy:** [#717](https://github.com/pasjonatprogramowania/ordynariat-app/issues/717)–[#727](https://github.com/pasjonatprogramowania/ordynariat-app/issues/727), [ADR-0060](0060-szyfrowanie-e2e-czatu.md), [ADR-0080](0080-cloudflare-workers-ai-provider.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md), [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md), [ADR-0114](0114-parowanie-odbiornika-mszy-kodem-qr.md), `apps/api/migrations/1751008200_chat_e2ee.js`, `packages/api-client/src/e2ee/keyStore.ts`
- **Uzupełnia:** [ADR-0060](0060-szyfrowanie-e2e-czatu.md) pkt 7. ADR-0060 pozostaje **Zatwierdzony** — ten ADR nie zastępuje jego decyzji, tylko dodaje warstwy odzysku i parowanie nowego urządzenia.

## Kontekst

ADR-0060 wprowadził szyfrowanie end-to-end czatu: serwer widzi tylko szyfrogram, a klucz prywatny jest `CryptoKey` **non-extractable** w IndexedDB (`ordynariat-chat-keys`, `packages/api-client/src/e2ee/keyStore.ts`). Odzysk miał jedną drogę: 20-znakowy kod odzyskiwania zapisany przez użytkownika na kartce (ADR-0060 pkt 7). Użytkownicy mają 30–70 lat, zwykle jeden telefon, logują się wyłącznie kodem OTP z e-maila (bez haseł). Utrata telefonu i kartki z kodem oznacza dziś nieodwracalną utratę całej historii czatu, a pomoc techniczna nie ma jak jej odzyskać. To najpoważniejszy praktyczny błąd obecnego modelu.

Signal rozwiązuje to stopniowo: SVR2/SVR3 pozwalają odzyskać klucz na nowym urządzeniu bez kartki (coś, co masz → dostęp do konta), a kod odzyskiwania zostaje ostatecznością; Linked Devices pozwalają przenieść klucze na nowe urządzenie skanem QR z już zalogowanego. Chcemy tej samej drabiny: najpierw urządzenie i passkey, potem świeże OTP, na końcu papierowy kod.

Ograniczenia, które muszą być spełnione:

- Bez nowych zależności npm, jeśli da się bez nich (AGENTS.md § 7); budżet initial JS < 275 kB gzip (ADR-0094).
- Wyłącznie WebCrypto i natywne API przeglądarki, bez własnych prymitywów kryptograficznych (ADR-0060).
- Offline-first: co da się zrobić lokalnie, robi się lokalnie (ADR-0005, ADR-0017).
- Zero treści wiadomości i danych osobowych poza obecnym zakresem; RODO (ADR-0010) i minimalizacja danych.
- Komponenty QR już istnieją: `qrcode-generator` w `packages/ui` i `ChatQrScannerDialog.vue` (ADR-0114).
- Najpierw ADR, dopiero potem kod (AGENTS.md § 10.1); implementacja to pakiet #717–#727.

## Decyzja

**Przyjmujemy czterowarstwowy odzysk kluczy E2E (od najwygodniejszego do ostatecznego) oraz parowanie nowego urządzenia kodem QR.** Żadna warstwa nie zastępuje warstwy awaryjnej: 20-znakowy kod z ADR-0060 pkt 7 zostaje i jest ostatnią linią obrony.

Warstwy są próbowane w kolejności 2 → 3 → 4, a warstwa 1 działa stale w tle i zapobiega utracie klucza:

### Warstwa 1 (lokalna): trwałość magazynu kluczy

1. Przed zapisaniem pierwszego klucza aplikacja prosi o `navigator.storage.persist()` i sprawdza `navigator.storage.persisted()`. Klucze trafiają do IndexedDB `ordynariat-chat-keys` jako `CryptoKey` non-extractable (structured clone), nigdy do `localStorage`.
2. W przeglądarkach bez trwałego magazynu (Safari/iOS potrafi usunąć dane witryny po kilku dniach bez użycia, jeśli aplikacja nie jest zainstalowana jako PWA) aplikacja pokazuje jasny komunikat: zainstaluj aplikację na ekranie głównym i/lub zapisz kod awaryjny. Degradacja jest widoczna, nigdy cicha.

### Warstwa 2 (Passkey PRF, zero-knowledge)

1. Wykrywanie: natywny WebAuthn Level 3 przez `PublicKeyCredential.getClientCapabilities()`; rozszerzenie `prf` w `extensions.prf`.
2. Passkey tworzony w authenticatorze użytkownika; przy odzysku asercja zwraca `prf.results.first` (32 B). Wynik PRF nigdy nie opuszcza urządzenia.
3. Wyprowadzenie klucza: HKDF-SHA256(PRF, sól losowa per blob, `info = "ordynariat-chat-passkey-v1|<userId>"`) → AES-256-GCM z losowym IV i AAD równym `info`. Szyfrowany jest ten sam ładunek odzysku co w warstwie 4 (klucz tożsamości i potrzebne klucze pokoi), w formacie bloba z wersją.
4. Na serwerze: `passkey_blob` (szyfrogram) i `passkey_credential_id` (które poświadczenie pokazać w `allowCredentials`), w rekordzie użytkownika z regułą „tylko właściciel".
5. Świadomie **bez `@simplewebauthn/browser`**: biblioteka nie wspiera PRF, a natywne API wystarcza — koszt bundla 0 kB. Brak wsparcia PRF → opcja jest ukryta, odzysk schodzi do warstwy 3/4.

### Warstwa 3 (auto-odzysk po świeżym OTP)

1. Kontrakt API (własne trasy PocketBase):
   - `POST /api/ordynariat/chat/e2ee/auto-recovery/seal` — zapis `auto_blob` (wymaga zalogowania; świeże OTP jest potrzebne dopiero do odczytu),
   - `POST /api/ordynariat/chat/e2ee/auto-recovery/unseal` — serwer odszyfrowuje `auto_blob` i zwraca kod odzyskiwania po świeżym OTP i limitach,
   - `DELETE /api/ordynariat/chat/e2ee/auto-recovery` — usuwa blob („Tryb ścisły").
2. `auto_blob` jest szyfrowany **serwerowym KEK**: AES-256-GCM, klucz per użytkownik = HKDF-Expand-SHA256(master `CHAT_E2EE_KEK_V1`, `info = "ordynariat-chat-auto-recovery-v1|<userId>"`), pierwsze 32 znaki hex wyniku (128 bitów, bo `$security.encrypt` w PocketBase przyjmuje klucz jako 32 znaki; etap Extract pominięty wg RFC 5869 § 3.3, bo master jest losowy). Master żyje wyłącznie w zmiennych środowiskowych/secrets serwera (nigdy w repo), z rotacją wg ADR-0010.
3. Docelowo KEK dzielony **Split-Key 2-of-2** z zewnętrznym kustodianem (wzorzec serwerowego proxy z ADR-0080): kontener API trzyma jeden udział, kustodian drugi. Do wdrożenia tego kroku pojedyncze przejęcie kontenera wystarcza do odszyfrowania `auto_blob`.
4. Twardy limit **5 prób**, potem blokada **15 min**; okno świeżego OTP **5 min** trzymane w `$app.store()` (pamięć procesu — restart wymaga nowego OTP, co nie osłabia ochrony). Każda próba, sukces i blokada trafiają do `security_events` (`type: 'incident'`), bez treści klucza.
5. „Tryb ścisły" to świadome wyłączenie warstwy 3 przez `DELETE`: wtedy zostają passkey i kod awaryjny.

### Warstwa 4 (awaryjny kod 20 znaków, ostateczność)

Bez zmian względem ADR-0060 pkt 7: PBKDF2-SHA256, 600 000 iteracji + AES-256-GCM, szyfrogram w `chat_key_backups.blob` (tylko właściciel). Kod ma 20 znaków bez znaków niejednoznacznych, jest sprowadzany do postaci kanonicznej i nigdy nie opuszcza urządzenia. W Koncie → Bezpieczeństwo czatu jest dostępny do podglądu, zapisu i wydruku.

### Parowanie urządzeń kodem QR (wzorowane na Signal Linked Devices)

Serwer jest przekaźnikiem i nie poznaje kluczy:

1. Zalogowane urządzenie (zwykle komputer z ekranem) tworzy rekord w `chat_device_pairings`: losowy `pairing_id` (≥ 128 bitów), efemeryczna para ECDH P-256 wygenerowana lokalnie, 4-cyfrowy `verify_code` i termin ważności **3 min**. QR zawiera `pairing_id`, efemeryczny klucz publiczny i `verify_code`.
2. Nowe urządzenie skanuje QR (`ChatQrScannerDialog.vue`), pokazuje 4-cyfrowy kod; użytkownik potwierdza zgodność z ekranem komputera (ochrona przed podmianą), generuje własną efemeryczną parę ECDH P-256 i wysyła klucz publiczny do rekordu (jednorazowo).
3. Obie strony liczą wspólny sekret ECDH → HKDF-SHA256 z `info = "ordynariat-chat-pair-v1|<pairingId>|<userId>"` → AES-256-GCM; ten sam ciąg jest AAD. Komputer szyfruje ładunek kluczy (`wrapPairingPayload`), szyfrogram trafia do rekordu.
4. Nowe urządzenie pobiera rekord raz i odszyfrowuje go (`unwrapPairingPayload`), zapisując klucze w swoim IndexedDB. Rekord jest kasowany po użyciu albo po TTL.
5. Reguły: tylko właściciel widzi i tworzy własne rekordy (bez listowania), jednorazowość egzekwowana w hooku. Reużywamy `qrcode-generator` (`packages/ui`) i `ChatQrScannerDialog.vue` — **0 nowych zależności npm**.

### Model zagrożeń

| Scenariusz | Czy atakujący odzyska klucz czatu? | Mechanizm |
| --- | --- | --- |
| Kopia bazy/backupu `pb_data` (same bloby) | **Nie** | `passkey_blob` jest zero-knowledge, kod 20 znaków to PBKDF2 600k po stronie klienta, a `auto_blob` bez KEK jest bezużyteczny. |
| Kompromitacja kontenera API (env z `CHAT_E2EE_KEK_V1` + baza) | **Warstwa 3: tak**; warstwy 2 i 4: nie | Świadomy koszt do czasu Split-Key 2-of-2 z kustodianem. Limity prób są obroną w głąb, nie ochroną przed pełną kompromitacją serwera. |
| Przejęcie skrzynki e-mail | **Warstwa 3: tak**; warstwy 2 i 4: nie | Kod OTP z przejętej skrzynki daje logowanie i świeże okno, a serwer sam używa KEK, więc `unseal` zwraca kod odzyskiwania. Łagodzą to: alert e-mail (trafia do tej samej skrzynki), wpis w `security_events` (bez wskazania osoby, więc pokazuje tylko, że do odczytu doszło) i „Tryb ścisły”, który wyłącza warstwę 3. To koszt odzysku bez kartki; włączenie klucza na produkcji jest decyzją właściciela. |
| Przejęcie sesji/przeglądarki na urządzeniu użytkownika | **Tak, dopóki klucze są odblokowane** | `non-extractable` chroni przed eksportem, nie przed użyciem w kontekście strony. |
| Superadmin/operator PocketBase bez KEK i bez urządzenia | **Nie** | Widzi tylko szyfrogramy. |
| Dostawca passkey (iCloud/Google) | **Nie** | Synchronizuje poświadczenie, ale PRF liczy się lokalnie w authenticatorze, a blob zostaje na naszym serwerze. |
| Złośliwy serwer aktywnie podmieniający dane | **Poza zakresem** | Jak w ADR-0060: brak weryfikacji odcisków kluczy. |
| Kradzież telefonu z blokadą systemu | **Ograniczone** | Klucze non-extractable; dostęp utrudnia blokada urządzenia. |
| Zgadywanie parowania QR | **Nie** | TTL 3 min, jednorazowość, kod 4 cyfr porównywany na obu ekranach; bez skanu nie ma sesji. |

### RODO

- **Zakres danych:** `passkey_credential_id` (identyfikator poświadczenia), `passkey_blob` i `auto_blob` (szyfrogramy), `chat_device_pairings` (identyfikator parowania, efemeryczny klucz publiczny, kod weryfikacyjny, termin ważności), `security_events` (typ `incident`, wynik, znacznik czasu, zamaskowany e-mail). Brak treści wiadomości i danych biometrycznych: biometria zostaje w authenticatorze, serwer dostaje wyłącznie zaszyfrowany blob.
- **Cel i podstawa:** bezpieczeństwo przetwarzania (art. 32 RODO) i realizacja usługi (art. 6 ust. 1 lit. b); audyt bezpieczeństwa (lit. f).
- **Retencja:** rekordy parowania kasowane po TTL 3 min i po użyciu; bloby trzymane do usunięcia przez użytkownika (Tryb ścisły) lub usunięcia konta; `security_events` wg istniejącej retencji (ADR-0085, ADR-0010).
- **Prawa osób:** eksport obejmuje metadane i szyfrogramy; usunięcie blobów uniemożliwia odszyfrowanie (crypto-shredding) poza warstwą 4, której kod ma użytkownik. Samoobsługowego usunięcia konta nie ma (ADR-0085) — działa procedura administratora.
- **Lokalizacja i powierzenia:** dane w `pb_data` na naszym serwerze (ADR-0010). Przyszły kustodian udziału Split-Key byłby nowym odbiorcą i wymaga umowy powierzenia przed wdrożeniem.
- **Transparentność:** polityka prywatności wymienia passkey i auto-odzysk; użytkownik widzi w Koncie, które warstwy ma aktywne.

## Konsekwencje

### Pozytywne

- Typowy scenariusz (nowy telefon, utracone urządzenie) kończy się odzyskiem historii bez kartki: świeże OTP → passkey/auto-odzysk, a kod awaryjny zostaje na wypadek utraty wszystkiego.
- Zero nowych zależności npm: WebCrypto, natywny WebAuthn i istniejące komponenty QR.
- Serwer nadal nie widzi treści; nowe bloby to szyfrogramy.
- Parowanie QR przenosi klucze end-to-end i oszczędza przepisywanie 20 znaków na komputerze.
- Warstwa 1 zmniejsza ryzyko cichej utraty kluczy przez czyszczenie magazynu przeglądarki.

### Negatywne / koszty

- Warstwa 3 to świadomy kompromis zaufania: serwer (kontener) potrafi odszyfrować `auto_blob`. Do spłaty jest Split-Key 2-of-2 z zewnętrznym kustodianem.
- Passkey PRF nie działa wszędzie (macierz przeglądarek i authenticatorów), a Safari może usuwać magazyn: więcej komunikatów degradacji i stanów UI do przetestowania.
- Dochodzi sekret operacyjny `CHAT_E2EE_KEK_V1`: zarządzanie, wymiana po incydencie (kasuje kopie, bez ponownego szyfrowania; [sekrety.md](../architecture/sekrety.md) § 4.15) i zakaz w repo.
- Warstwy odzysku to nowy, wrażliwy kod kryptograficzny: wymagany przegląd kryptograficzny i testy wektorowe przed produkcją.
- Cztery warstwy mogą mylić użytkownika 30–70 lat: UI musi pokazywać jedną zalecaną ścieżkę, a szczegóły chować pod „Bezpieczeństwo czatu".
- Licznik prób i blokada są w bazie (`failed_unseal_attempts`, `unseal_locked_until`) i przetrwają restart API; w pamięci procesu jest tylko okno świeżego OTP.

### Neutralne

- ADR-0060 pkt 7 pozostaje w mocy jako warstwa 4; `chat_key_backups.blob` i nowe `passkey_blob`/`auto_blob` współistnieją.
- `auto_blob` z założenia nie jest zero-knowledge (szyfrowany kluczem serwera); pozostałe warstwy są.
- Rekord parowania jest efemeryczny (3 min), więc nie zmienia trwałego modelu danych czatu.
- Prace są rozdzielone na issues #717–#727; ten ADR opisuje całość, a nie pojedyncze wdrożenie.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko kod 20 znaków (stan ADR-0060) | Utrata kartki = utrata historii; osoby 30–70 lat gubią kartki. |
| Passkey jako jedyna warstwa | Wymaga PRF, nie każde urządzenie go ma; utrata passkeya bez kodu = utrata historii. |
| Klucz trzymany jawnie na serwerze / odzysk przez administratora | Serwer czyta treść — łamie E2E (ADR-0060). |
| `@simplewebauthn/browser` | Nie wspiera PRF; wrapper dodaje bundle bez wartości. |
| PIN jak w Signal SVR (bez OTP) | Produkt nie ma haseł ani PIN-ów; OTP jest jedynym sekretem logowania (ADR-0003). |
| 12-słowny mnemonic zamiast kodu 20 znaków | Dłuższy do przepisania i gorszy dla 30–70 lat; kod już istnieje i ma 100 bitów entropii. |
| Kopiowanie klucza e-mailem lub plikiem | Klucz jest non-extractable; eksport osłabia E2E. |
| Parowanie kodem 6-cyfrowym wpisywanym ręcznie | Dłuższe i bardziej podatne na błąd; QR i skaner już są w repo. |
| Nowa biblioteka QR | `qrcode-generator` i `ChatQrScannerDialog.vue` już są (YAGNI). |

## Powiązane

- Issues: [#717](https://github.com/pasjonatprogramowania/ordynariat-app/issues/717)–[#727](https://github.com/pasjonatprogramowania/ordynariat-app/issues/727) (pakiet zadań odzysku kluczy i parowania urządzeń)
- Dokumentacja: [ADR-0060](0060-szyfrowanie-e2e-czatu.md), [ADR-0080](0080-cloudflare-workers-ai-provider.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md), [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md), [ADR-0114](0114-parowanie-odbiornika-mszy-kodem-qr.md), [RODO](../architecture/rodo.md), [model danych](../architecture/model-danych.md), [sekrety](../architecture/sekrety.md)
