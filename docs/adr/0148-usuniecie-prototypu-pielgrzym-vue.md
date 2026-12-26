# ADR-0148: Usunięcie prototypu `legacy/pielgrzym-vue`

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Zweryfikowano z kodem:** 2026-12-26
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0001](0001-monorepo-npm-workspaces.md), [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md), `apps/api/seed/seed.mjs`, `apps/api/Dockerfile`, `apps/api/content/catalog.json`

## Kontekst

Prototyp zastąpiła aplikacja `apps/web`. Od 2026-10-11 nikt go nie zmieniał, a jego `package-lock.json` miał zgłoszenia podatności Dependabota. Używany był tylko folder `src/data`: seed czyta z niego plan i miejsca, a rejestr treści wskazuje go jako źródło 10 demonstracyjnych pieśni i modlitw.

## Decyzja

Przyjmujemy usunięcie katalogu `legacy/` i przeniesienie danych prototypu, bez zmiany ich treści, do `apps/api/seed/data/prototype/`. Seed, obraz API i rejestr treści wskazują nowe miejsce. Etap 8 planu migracji (`docs/migracja/README.md`) jest tym samym wykonany.

## Konsekwencje

### Pozytywne

- Znikają nieużywane paczki i ich zgłoszenia podatności.
- Dane seeda leżą obok seeda; obraz API nie kopiuje już nic spoza `apps/api`.

### Negatywne / koszty

- Prototypu nie da się uruchomić bez przywrócenia kodu z historii Gita (commit `4bc69752`).

### Neutralne

- Starsze ADR-y, raporty i `docs/recon/` nadal cytują ścieżki `legacy/pielgrzym-vue/…`. Opisują stan z dnia powstania.
- Prawa do 10 demonstracyjnych pieśni i modlitw są nadal nieustalone; pozostają nieopublikowane.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Usunięcie samych plików paczek | Zostaje martwy kod, którego nie da się uruchomić. |
| Aktualizacja paczek prototypu | Praca nad kodem, którego nikt nie używa. |

## Powiązane

- Dokumentacja: `apps/api/seed/README.md`, `docs/migracja/README.md`
