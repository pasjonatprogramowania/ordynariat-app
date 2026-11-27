# ADR-0054: Kod QR obecności („.”) oraz uprawnienie `camera=(self)`

- **Status:** Zatwierdzony
- **Data:** 2026-11-27
- **Decydenci:** zespół produktu i bezpieczeństwa (zlecenie UX obecności w terenie, 2026-11)
- **Dotyczy:** `apps/api/hooks/lib/attendanceQr.js`, `apps/api/hooks/chatAttendance.pb.js`, `packages/ui/src/components/chat/ChatAttendanceQrDialog.vue`, `packages/ui/src/components/chat/ChatQrScannerDialog.vue`, `infra/caddy/Caddyfile`, `docs/architecture/bezpieczenstwo.md`, [ADR-0052](0052-obecnosc-qr-token-kolekcja.md)

## Kontekst

Praktyka terenowa podczas wyjazdów pielgrzymkowych pokazała dwie bariery w [ADR-0052](0052-obecnosc-qr-token-kolekcja.md):

1. Skaner QR działa w terenie z naklejkami umieszczonymi w autobusach przed wygenerowaniem poszczególnych sprawdzeń obecności — kierowca/opiekun nakleja stały kod QR niosący prosty symbol `.`, podczas gdy każde sprawdzenie z [ADR-0052](0052-obecnosc-qr-token-kolekcja.md) wymagało unikalnego 24-znakowego tokenu.
2. Nagłówek `Permissions-Policy` w `infra/caddy/Caddyfile` miał `camera=()`, co na niektórych przeglądarkach blokowało wywołanie `navigator.mediaDevices.getUserMedia(...)`, a kod `ChatQrScannerDialog.vue` uruchamiał kamerę na żywo wyłącznie przy obecności `window.BarcodeDetector` (niedostępnego m.in. w Firefox).

Jednocześnie musimy zachować ścisłe CSP (`script-src 'self'` bez `'unsafe-inline'` i `'unsafe-eval'`) — ostrzeżenia z wtyczek przeglądarki (`inpage.js`) nie są podstawą do osłabiania CSP aplikacji.

## Decyzja

1. **Przyjmujemy stały uniwersalny kod QR obecności `'.'` obok unikalnego `qrToken`.** Funkcja `tokenMatches(expected, code)` w `apps/api/hooks/lib/attendanceQr.js` akceptuje albo zgodny token sprawdzenia (w constant time), albo dokładny znak `'.'` (po `.trim()`), o ile samo sprawdzenie ma przypisany `qrToken` w `chat_attendance_tokens`. Dowolna inna wartość jest odrzucana błędem `400 invalid_qr`.
2. **`ChatAttendanceQrDialog.vue` generuje kod QR dla wartości `'.'`** i wyświetla ją tekstowo pod obrazkiem, aby jednoznacznie komunikować oczekiwany znak w autobusie/grupie.
3. **`Permissions-Policy` dopuszcza kamerę wyłącznie dla własnego originu (`camera=(self)`).** `infra/caddy/Caddyfile` oraz `docs/architecture/bezpieczenstwo.md` zmieniają `camera=()` na `camera=(self)` przy zachowaniu `microphone=()`, `payment=()` oraz nienaruszonej dyrektywy `script-src 'self'`.
4. **`ChatQrScannerDialog.vue` prosi o dostęp do kamery przez `getUserMedia` w każdej przeglądarce** (z dekodowaniem klatek przez `BarcodeDetector` lub fallback `@zxing/library` na canvas, oraz ręcznym wyborem zdjęcia jako fallback).

## Konsekwencje

### Pozytywne
- Jedna naklejka QR z symbolem `.` w autobusie działa dla wszystkich sprawdzeń obecności bez ponownego drukowania przy każdym sprawdzeniu.
- Skaner w czacie pyta o uprawnienie kamery i skanuje na żywo także w przeglądarkach bez natywnego `BarcodeDetector`.
- Zachowany zostaje serwerowy model zapisu `chat_attendance_entries` z [ADR-0052](0052-obecnosc-qr-token-kolekcja.md) i ścisłe CSP `script-src 'self'`.

### Negatywne / koszty
- Kod `.` jest prosty i wspólny między sprawdzeniami — świadomy wybór operacyjny zmniejszający barierę wejścia względem pełnego kryptograficznego proof-of-presence z [ADR-0052](0052-obecnosc-qr-token-kolekcja.md).

### Neutralne
- Dotychczasowe testy i klienci skanujący pełny 24-znakowy `qrToken` nadal działają bez zmian (kompatybilność wsteczna).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pozostawienie wyłącznie losowego 24-znakowego `qrToken` | Wymaga druku nowej kartki przy każdym sprawdzeniu obecności zamiast jednej naklejki w autobusie |
| Poluzowanie CSP (`unsafe-eval` / inline dla `inpage.js`) | Krytyczne ryzyko XSS przy tokenie sesji w `localStorage`; `inpage.js` pochodzi z zewnętrznej wtyczki przeglądarki |
| Zdjęcie z aparatu zamiast `getUserMedia` | Wymaga zbyt wielu kliknięć na telefonie przy wejściu do autobusu i nie pyta o kamerę po kliknięciu „Zaznacz obecność” |

## Powiązane

- [ADR-0052](0052-obecnosc-qr-token-kolekcja.md) (rozszerzenie)
- `docs/architecture/bezpieczenstwo.md`
