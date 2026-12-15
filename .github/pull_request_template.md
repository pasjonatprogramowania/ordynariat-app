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

## Powiązane issue

Closes #
Refs #

## Jak to przetestować (dla recenzenta)

<!-- Kroki, które recenzent wykona samodzielnie. Nie "testy przechodzą". -->

1.
2.

## Dowód wykonania

<!-- Wklej WYNIK poleceń, nie ich opis. Fragment wystarczy. -->

```
$ npm run test
...

$ npm run build
...
```

<!-- Dla zmian UI: zrzuty ekranu 360 px (mobile) i 1280 px (desktop). Dla zmian PWA: wynik Lighthouse. -->

## Wynik Lighthouse

<!-- Z-14/D-05: wpisz zmierzone wartości. Budżet: LCP <= 2500 ms, CLS <= 0.1, JS <= 275 kB gzip (ADR-0094). -->

- LCP: ___ ms
- CLS: ___
- initial JS: ___ kB gzip
- performance: ___

## Zakres zmian

| Plik | Co się zmienia |
| ---- | -------------- |
|      |                |

## Checklista

### Zawsze

- [ ] Przeczytałem `AGENTS.md` i odpowiednie ADR-y
- [ ] Zmieniłem tylko pliki w zakresie zadania (`git diff --stat`)
- [ ] Brak sekretów, kluczy, danych osobowych w zmianach
- [ ] `npm run lint` przechodzi
- [ ] `npm run typecheck` przechodzi
- [ ] `npm run test` przechodzi (nowe testy dodane dla nowego zachowania)
- [ ] `npm run build` przechodzi
- [ ] Dowód wykonania wklejony powyżej (nie zapewnienie)
- [ ] Nie wykonano żadnej operacji na GitHubie bez zgody (AGENTS.md § 3)

### Gdy dotyczy

- [ ] Zmiana architektury → nowy ADR w `docs/adr/` (numer w tytule commita)
- [ ] Zmiana modelu danych → aktualizacja `docs/architecture/model-danych.md`
- [ ] Nowa kolekcja → test reguł dostępu, w tym **negatywny**
- [ ] Zmiana zakresu danych osobowych → aktualizacja `docs/architecture/rodo.md` i wskazanie wiersza rejestru (numer w § 2)
- [ ] Nowa zależność → uzasadnienie w 3 pytaniach z `AGENTS.md` § 7
- [ ] Zmiana UI → zrzuty ekranu przed/po
- [ ] Zmiana niezmiennika designu (radius 0, paleta, Poppins) → **wymaga zgody właściciela**
- [ ] Zmiana kontraktu API → aktualizacja `packages/api-client` i dokumentacji API
- [ ] Nowa zakładka lub zmieniony przepływ → zaktualizowana sekcja w `apps/web/src/features/assistant/knowledge/chatbot-knowledge.md` (`npm run docs:check` przechodzi)

## Czego ten PR NIE obejmuje

<!-- Świadomie odłożone. Link do issue, jeśli istnieje. -->

## Ryzyko i rollback

<!-- Co może pójść nie tak i jak to cofnąć. "Brak ryzyka" jest odpowiedzią podejrzaną. -->
