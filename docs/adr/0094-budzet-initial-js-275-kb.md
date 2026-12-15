# ADR-0094: Budżet initial JS 275 kB gzip

- **Status:** Zatwierdzony
- **Data:** 2026-12-15
- **Zweryfikowano z kodem:** 2026-12-15
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** ADR-0005 pkt 7 (wiersz „rozmiar initial JS < 250 kB gzip”), `AGENTS.md` § 8.4, `scripts/check-bundle-size.mjs`, `tests/lighthouse/lighthouserc.json`, `tests/lighthouse/budgets.json`, `docs/architecture/wydajnosc.md`, #472

## Kontekst

ADR-0005 ustalił budżet initial JS < 250 kB gzip. Aplikacja urosła (asystent, czat, nagrania, flagi
funkcji per grupa) i na `master` zużywa 99,5% budżetu: Lighthouse mierzy 254,7 kB skryptów na `/plan`
przy limicie 256 000 B. Flagi funkcji per grupa (#472) dokładają ok. 2 kB (store, guard routera)
i przekraczają limit o 891 B. Każda kolejna funkcja w ścieżce startowej wymagałaby wycinania kodu
z innych miejsc albo omijania zasady. Właściciel zdecydował (2026-12-15) o podniesieniu budżetu
w związku z rozbudową aplikacji.

## Decyzja

Przyjmujemy budżet initial JS **< 275 kB gzip** (281 600 B) w miejsce 250 kB z ADR-0005 pkt 7.
Pozostałe wskaźniki ADR-0005 pkt 7 i `AGENTS.md` § 8.4 bez zmian: LCP < 2,5 s na 4G, CLS < 0,1.
Limit obowiązuje w `scripts/check-bundle-size.mjs` (`INITIAL_JS_LIMIT_BYTES`) i w `tests/lighthouse/budgets.json`.

Asercja Lighthouse `resource-summary:script:size` mierzy coś innego: wszystkie skrypty pobrane
na `/plan` (initial JS i leniwy chunk widoku). Dostaje limit **300 kB** (307 200 B), czyli 25 kB
zapasu ponad budżet initial JS, żeby szum pomiaru i chunk widoku nie czerwieniły bramki.
Pomiar na 2026-12-15: 250,9 kB.

## Konsekwencje

### Pozytywne
- Ok. 10% zapasu na funkcje w ścieżce startowej bez obchodzenia bramki.
- Jeden spójny limit we wszystkich narzędziach i dokumentach.

### Negatywne / koszty
- Start na słabym telefonie i 4G może się wydłużyć o ułamek sekundy; pilnuje tego dalej LCP < 2,5 s.
- Zapas łatwo przejeść — moduły startowe nadal importują z wąskich podścieżek pakietu shared
  (np. `@ordynariat/shared/features`), a ciężkie funkcje ładujemy leniwie.

### Neutralne
- Starsze ADR-y cytujące 250 kB (0014, 0057, 0059, 0064) opisują stan z chwili decyzji; obowiązuje ten ADR.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić 250 kB i wycinać kod przy każdej funkcji | Koszt pracy przy każdym PR, presja na omijanie bramki |
| Leniwe ładowanie store flag i guardu | Guard musi działać przy pierwszej nawigacji; opóźnienie pokazałoby wyłączoną zakładkę |
| 300 kB | Za duży skok bez pomiaru wpływu na LCP na słabych telefonach |
