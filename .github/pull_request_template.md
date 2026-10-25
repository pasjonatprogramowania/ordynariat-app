<!--
Szablon Pull Requesta. Wypełnij WSZYSTKIE sekcje. Pusty szablon = PR wraca bez review.
Zasady: AGENTS.md (agenci) i CONTRIBUTING.md (ludzie).
-->

## Co i dlaczego

<!-- 1-3 zdania. Co się zmienia i po co. Bez "poprawiono różne rzeczy". -->

## Zadanie z backlogu

<!-- Identyfikator pakietu, np. Z-16, oraz zadania szczegółowego, np. D-06. -->

- Pakiet:
- Zadanie:

## Jak przetestować (dla recenzenta)

<!-- Kroki, które recenzent wykona samodzielnie. Nie "testy przechodzą". -->

1.
2.

## Dowód wykonania

<!-- Wklej WYNIK poleceń, nie ich opis. Fragment wystarczy. -->

```
$ npm run lint
...

$ npm run typecheck
...

$ npm run test
...

$ npm run build
...
```

## Wynik Lighthouse

<!-- Dla zmian w apps/web. Budżet: LCP <= 2500 ms, CLS <= 0.1, initial JS <= 250 kB gzip. -->

- LCP: ___ ms
- CLS: ___
- initial JS: ___ kB gzip

## Zakres zmian

| Plik | Co się zmienia |
| ---- | -------------- |
|      |                |

## Checklista (AGENTS.md §12)

- [ ] Przeczytałem `AGENTS.md` i odpowiednie ADR-y
- [ ] Zmieniłem tylko pliki w zakresie zadania (`git diff --stat`)
- [ ] Sprawdziłem, czy nie naruszam niezmienników designu (`AGENTS.md` §8.3)
- [ ] Brak sekretów, kluczy, danych osobowych w zmianach
- [ ] Nowe testy dodane dla nowego zachowania, wszystkie testy przechodzą (wynik wklejony powyżej)
- [ ] `npm run lint` przechodzi (wynik wklejony powyżej)
- [ ] `npm run typecheck` przechodzi (wynik wklejony powyżej)
- [ ] `npm run build` przechodzi (wynik wklejony powyżej)
- [ ] Zaktualizowałem dokumentację, jeśli zmiana jej dotyczy
- [ ] Dodałem ADR, jeśli zmiana dotyczy architektury
- [ ] Zaktualizowałem issue / kryteria akceptacji
- [ ] Podałem dowód wykonania (polecenia + wyniki), nie zapewnienie
- [ ] Nie wykonano żadnej operacji na GitHubie bez zgody (`AGENTS.md` §3)
- [ ] Wskazałem, czego nie udało się zrobić lub co wymaga decyzji człowieka

## Czego ten PR NIE obejmuje

<!-- Świadomie odłożone. Link do issue, jeśli istnieje. -->

## Ryzyko i rollback

<!-- Co może pójść nie tak i jak to cofnąć. "Brak ryzyka" jest odpowiedzią podejrzaną. -->
