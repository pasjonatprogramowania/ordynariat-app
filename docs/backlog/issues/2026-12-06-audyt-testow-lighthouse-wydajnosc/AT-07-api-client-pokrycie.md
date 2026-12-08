# AT-07 — Repozytoria RODO/obecności i transport kluczy E2EE bez testów

- **Priorytet:** P1
- **Warstwa:** api-client, testy, rodo, bezpieczeństwo
- **Etykiety:** `faza:6-testy`, `warstwa:jakosc`
- **Powiązane:** #338, ADR-0006

## Problem

Bramka pokrycia (`check-coverage.mjs`) sprawdza tylko `packages/shared`
i opcjonalnie `apps/api/hooks` — zgodnie z ADR-0006. Reszta kodu nie ma progu,
ale niektóre pliki `packages/api-client` są krytyczne i mają bardzo niskie
pokrycie:

| Plik | Pokrycie linii |
| --- | --- |
| `packages/api-client/src/repositories/gdprRepo.ts` | **7,7%** |
| `packages/api-client/src/repositories/attendanceRepo.ts` | **7,7%** |
| `packages/api-client/src/e2ee/chatKeyTransport.ts` | **7,4%** |

`gdprRepo` obsługuje eksport danych, wniosek o usunięcie konta i potwierdzenie
kodem; `attendanceRepo` — obecność w czacie; `chatKeyTransport` — przekazywanie
kluczy E2EE. Błędy mapowania odpowiedzi, timeoutów i stanów offline nie są
pokryte testami jednostkowymi. E2E częściowo przechodzi ścieżkę szczęśliwą,
ale nie sprawdza błędów i nie jest bramką dla tych plików.

Ogólny wynik lokalnego przebiegu: **69,46% linii, 59,38% funkcji, 58,06%
gałęzi**, przy zaliczonej bramce `shared` 95,9% — czyli bramka nie widzi
reszty. To nie jest naruszenie ADR (próg dotyczy `shared`/`api/hooks`), ale
luka w testach krytycznych kontraktów.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `npm run test:coverage` (2026-12-06) | shared 95,9% OK; overall 69,46% linii; `gdprRepo` 7,69%, `attendanceRepo` 7,69%, `chatKeyTransport` 7,4%. |
| `scripts/check-coverage.mjs:74-166` | Bramka liczy tylko `packages/shared` (i opcjonalnie `api-hooks`). |
| `docs/adr/0006-strategia-testow.md:31-33` | Kontrakty `packages/api-client`: obsługa błędów, timeoutów i stanów offline. |
| `docs/adr/0006-strategia-testow.md:49-51` | Próg 70% tylko dla `shared` i `api/hooks`; widoki bez progu. |
| `packages/api-client/src/repositories/gdprRepo.ts` | Eksport, deletion-request, deletion-confirm, requestRight — same `try/catch` i mapowanie `Result`. |
| `packages/api-client/src/e2ee/chatKeyTransport.ts` | Transport kluczy E2EE — brak testów ścieżek błędów. |

## Zakres

- [ ] Dodać testy jednostkowe/kontraktowe (MSW lub atrapa klienta) dla
      `GdprRepository`: sukces eksportu, błąd 401/403/500, timeout, brak pól
      w odpowiedzi, poprawny `filename` i `recordCount`.
- [ ] Dla `ChatAttendanceRepository`: list/create/confirm — sukces, 403,
      404, 409/429, timeout; mapowanie na `Result`.
- [ ] Dla `chatKeyTransport`: sukces, brak klucza, błąd sieci, niepoprawny
      format; brak wycieku sekretów do logów.
- [ ] Rozszerzyć `check-coverage.mjs` o próg dla tych plików (np. 70% linii)
      albo wpisać je do grupy `api-client` z jawnym progiem; zmiana progu =
      aktualizacja ADR-0006.
- [ ] Sprawdzić negatywnie: zepsuć mapowanie błędu w `gdprRepo`, potwierdzić
      czerwony test.

## Kryteria akceptacji

- [ ] Każda z trzech klas ma testy ścieżki szczęśliwej i błędów.
- [ ] Testy nie wychodzą do sieci (MSW/atrapa), działają w Vitest.
- [ ] Bramka pokrycia obejmuje te pliki albo dokumentacja jawnie wyjaśnia,
      dlaczego nie.
- [ ] Testy failują przy celowej regresji mapowania błędów.

## Ryzyka

- Testy kontraktowe nie mogą udawać integracji z PocketBase — reguły dostępu
  dalej wymagają testów integracyjnych (AT-01).
- Nie podnosić globalnego progu bez pokrycia widoków; ADR-0006 świadomie tego
  nie wymaga, więc próg powinien być celowany w krytyczne moduły.

## Jak sprawdzić

```powershell
npm run test:coverage
# wynik per plik: coverage/coverage-summary.json
Select-String -Path coverage/coverage-summary.json -Pattern 'gdprRepo|attendanceRepo|chatKeyTransport'
```
