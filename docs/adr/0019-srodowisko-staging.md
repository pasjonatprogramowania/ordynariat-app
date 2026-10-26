# ADR-0019: Środowisko staging na tym samym serwerze co produkcja

- **Status:** Zatwierdzony
- **Data:** 2026-10-25
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `infra/docker`, `infra/caddy`, `.env.staging.example`, `.github/workflows`
- **Uzupełnia:** [ADR-0009](0009-cicd-github-actions.md) pkt 9

## Kontekst

[ADR-0009](0009-cicd-github-actions.md) pkt 9 przewiduje trzy środowiska
(`local`, `staging`, `production`) na tym samym compose, różniące się zmiennymi.
Nie rozstrzyga jednak, gdzie staging fizycznie działa, kto ma do niego dostęp
i jakie dane może zawierać. Bez tych rozstrzygnięć każda próba konfiguracji
(np. CSP z D-04, migracje z D-14) odbywałaby się na produkcji — czyli na danych
uczestników. Zadanie D-13 wymaga osobnego środowiska z własną bazą, własnymi
sekretami i własną domeną.

## Decyzja

**Staging działa na tym samym serwerze (hostingu) co produkcja**, jako osobny
projekt compose `ordynariat-staging` (`infra/docker/docker-compose.staging.yml`
jako nakładka na `docker-compose.yml`):

- osobne wolumeny: `pb_data_staging`, `caddy_data_staging`, `caddy_config_staging`,
  `caddy_logs_staging` — staging nie ma dostępu do wolumenów produkcji;
- osobne sekrety `STAGING_*` i osobne konto superadministratora PocketBase;
- domena `staging.<APP_DOMAIN>` (lokalnie porty hosta `8081`/`8444`/`8091`);
- dostęp ograniczony: HTTP Basic Auth w Caddy (`infra/caddy/staging.caddy`)
  oraz nagłówek `X-Robots-Tag: noindex` — środowisko nie jest publiczne
  i nie może być indeksowane;
- dane wyłącznie fikstury i dane z domeny `example.com` (`SEED_ON_START=true`);
  **zakaz kopiowania bazy produkcyjnej** — nawet zanonimizowanej, bo anonimizacja
  bez procesu i dokumentacji narusza zasadę minimalizacji ([ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) pkt 2);
- staging ma własny, szyfrowany backup (ta sama procedura co produkcja);
  testy odtworzenia (D-17) wykonujemy na stagingu, nie na produkcji;
- retencja: środowisko odtwarzane od zera co miesiąc — staging nie jest archiwum;
- wdrożenia: ten sam workflow co produkcja (D-10), najpierw staging, potem
  produkcja; tagi `v*-rc` wdrażają się na staging i przechodzą smoke test.

## Konsekwencje

### Pozytywne

- Migracje, CSP, HTTPS i kafelki mapy testujemy na realnej konfiguracji
  serwerowej, zanim dotkną danych uczestników.
- Testy odtworzenia backupu mają bezpieczne miejsce — staging, nie produkcja.
- Jeden serwer, jeden workflow — brak dryfu między procedurą stagingową
  a produkcyjną.

### Negatywne / koszty

- **Koszt:** staging zjada pamięć i dysk tego samego serwera (drugi zestaw
  kontenerów i wolumenów) — limity `mem_limit` trzeba liczyć podwójnie.
- **Ryzyko pomylenia środowisk:** dwa stacki na jednym hoście (porty, wolumeny,
  `.env` vs `.env.staging`) — pomyłka pliku env kieruje ruch albo sekrety
  w złe miejsce. Mitygacja: jawne nazwy (`ordynariat-staging`, `*_staging`),
  różne porty hosta, `APP_ENV=staging` widoczne w logach.
- **Dyscyplina sekretów:** osobne sekrety do rotowania i backupowania;
  skopiowanie sekretu produkcyjnego „na chwilę" to incydent.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Staging lokalny (tylko override compose na laptopie) | Nie odwzorowuje TLS, CSP ani warunków serwerowych — testy D-04/D-14 byłyby pozorne. |
| Osobny serwer na staging | Wiernie, ale podwójny koszt hostingu przy skali jednej osoby utrzymującej projekt. |
| Brak stagingu (testy na produkcji) | Każda próba konfiguracji ryzykuje danymi uczestników; sprzeczne z ADR-0010. Odrzucone bezwarunkowo. |
| Staging współdzielący wolumen `pb_data` z produkcją | Jeden błąd komendy (`down -v`, restore) kasuje produkcję; brak izolacji danych. Odrzucone bezwarunkowo. |

## Powiązane

- [ADR-0009](0009-cicd-github-actions.md) pkt 9 — środowiska `local`/`staging`/`production`
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) pkt 2 — minimalizacja, zakaz kopii bazy
- Zadania: D-10 (workflow wdrożenia), D-13 (staging), D-17 (test odtworzenia backupu)
