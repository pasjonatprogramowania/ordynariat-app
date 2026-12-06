# AT-01 — CI uruchamia 14 z 53 plików testów integracyjnych

- **Priorytet:** P1
- **Warstwa:** infra, api, testy
- **Etykiety:** `faza:6-testy`, `warstwa:jakosc`, `warstwa:infrastruktura`
- **Powiązane:** #338 (audyt nadrzędny)

## Problem

Bramka CI uruchamia ręcznie wybrany podzbiór testów integracyjnych: 11 plików
PocketBase + 3 pliki DR. W repozytorium jest **53 pliki** `tests/integration/**/*.test.mjs`,
więc **38 plików nigdy nie działa w CI**. Wśród nich są testy RODO, reguł dostępu,
czatu i bezpieczeństwa:

- `gdpr.test.mjs`, `consent.test.mjs`, `access-log.test.mjs`, `retention.test.mjs`
- `security-api-rules.test.mjs`, `security-hardening.test.mjs`
- `chat-anon-access.test.mjs`, `chat-e2ee.test.mjs`, `chat-group-room.test.mjs`,
  `chat-mentions.test.mjs`, `chat.test.mjs`
- `optimistic-concurrency.test.mjs`, `participants-validation.test.mjs`,
  `pilgrimage-scope.test.mjs`, `rate-limit-ip.test.mjs` i inne

Zielony master nie jest więc dowodem, że te obszary działają. Problem jest
znany z komentarza w CI („pełny zestaw uruchamiamy lokalnie”), ale obejmuje
dokładnie te testy, które chronią dane osobowe i dostęp do treści.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `.github/workflows/ci.yml:250-287` | Jawna lista 14 plików uruchamianych w jobie `integration`. |
| `tests/integration/**/*.test.mjs` | 53 pliki; policzone poleceniem z sekcji „Jak sprawdzić”. |
| `tests/integration/run-all.mjs:1-30` | Gotowy runner całego zestawu na jednym świeżym PocketBase (port 8091, katalog tymczasowy), więc problem współdzielonych portów ma już rozwiązanie. |
| `docs/adr/0006-strategia-testow.md:31-33` | Piramida zakłada testy integracyjne reguł dostępu i kontraktów API. |

Przykład pliku poza CI: `tests/integration/gdpr.test.mjs` — eksport danych,
wnioski i dwuetapowe usuwanie konta; `tests/integration/security-api-rules.test.mjs`
— reguły dostępu do kolekcji.

## Zakres

- [ ] Uruchomić w CI cały zestaw przez `npm run test:integration`
      (jeden serwer PocketBase na 8091, pliki seryjnie) **albo** podzielić go
      na równoległe joby z osobnymi serwerami i portami.
- [ ] Nie zwiększać limitu joba bez potrzeby: najpierw zmierzyć czas pełnego
      przebiegu; jeśli przekracza 35 min, podzielić na 2-3 shardy po katalogach.
- [ ] Jeśli któryś plik naprawdę nie może działać w CI, wpisać go na jawną
      listę wyjątków z linkiem do issue i uzasadnieniem; domyślnie działa
      wszystko.
- [ ] Dodać artefakt logów przy niepowodzeniu (już istnieje dla wybranych plików).
- [ ] Sprawdzić bramkę negatywnie: zepsuć jedną asercję w `gdpr.test.mjs`,
      uruchomić CI, potwierdzić czerwony job, cofnąć zmianę.

## Kryteria akceptacji

- [ ] CI uruchamia 53/53 plików (albo 53 minus jawnie udokumentowane wyjątki).
- [ ] Job `integration` jest zielony na `master` po zmianie.
- [ ] Test RODO/reguł dostępu/czatu faktycznie failuje przy celowej regresji.
- [ ] Czas joba mieści się w limicie (albo shardy mieszczą się w limitach).
- [ ] `docs/architecture/operacje.md` i `tests/unit/ci/branch-protection.test.mjs`
      zaktualizowane, jeśli zmieniają się nazwy jobów.

## Ryzyka

- Pełny zestaw może być wolny i wrażliwy na limity OTP/PocketBase — dlatego
  runner `run-all.mjs` stawia jeden serwer i uruchamia pliki seryjnie.
- Równoległe shardy muszą mieć osobne katalogi danych i porty; nie współdzielić
  `.tmp-tests`.
- Lokalny `npm run test:integration` na tym checkoutcie Windows failuje przy
  migracjach (`unable to open database file`); pełny przebieg działa w CI na
  Ubuntu. Naprawić runner Windows albo jawnie udokumentować, że jest tylko
  CI/Linux — nie zostawiać komentarza, że działa lokalnie, jeśli nie działa.

## Jak sprawdzić

```powershell
(Get-ChildItem tests/integration -Recurse -Filter *.test.mjs).Count
npm run test:integration
```
