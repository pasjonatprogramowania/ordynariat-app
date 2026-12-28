# ADR-0100: Zakres budżetów bramki Lighthouse

- **Status:** Zatwierdzony
- **Data:** 2026-12-15
- **Decydenci:** właściciel (akceptacja 2026-12-28 w ramach Fali 2), agent (poprawki PR #555 fali 3)
- **Dotyczy:** #393, [ADR-0094](0094-budzet-initial-js-275-kb.md), [ADR-0005](0005-pwa-offline-first.md) pkt 7, `tests/lighthouse/budgets.json`, `tests/lighthouse/lighthouserc.json`, `scripts/check-bundle-size.mjs`, [`docs/architecture/wydajnosc.md`](../architecture/wydajnosc.md)

## Kontekst

`budgets.json` deklarował budżety fontów (400 kB) i obrazów (300 kB), ale
`lighthouserc.json` ich nie egzekwował (#393) - asercje dodaje PR #555. Pomiar w CI
(mediana 5 przebiegów, mobile 4G, artefakt `dist-web` bez `VITE_PB_URL`) pokazuje,
że zadeklarowane wartości są o rząd wielkości większe niż zasoby bramkowanej
strony: na `/plan` ładuje się 30 548 B fontów (4 pliki `woff2`) i 0 B obrazów.
Progi 400 kB / 300 kB nigdy nie mogły zawieść, czyli nie były bramką.

Bramkowana strona to statyczny ekran startowy bez sesji i API - nie pełny plan
z danymi. Pełny, zalogowany plan przekracza inne limity bramki (507,6 kB skryptów
przy 307,2 kB, 5,38 s TTI przy 3,5 s), więc jego pomiar wymaga osobnego zadania
(opis w `docs/architecture/wydajnosc.md`).

Równolegle ten PR usuwa martwy T-16 (E2E `performance.spec.ts` z
`test.skip(true)`). Panel admina nie ma budżetu JS: `scripts/check-bundle-size.mjs`
sprawdza tylko `apps/web/dist`, a start JS admina to ok. 629 kB gzip. ADR-0094
(275 kB) dotyczy aplikacji pielgrzyma i nie da się go zastosować do admina bez
wycięcia funkcji panelu. `AGENTS.md` § 10.1 wymaga ADR-a dla takiego odstępstwa.

## Decyzja

Przyjmujemy zakres bramki Lighthouse oparty na pomiarze:

1. **Fonty: 38 400 B** w `resource-summary:font:size` - pomiar CI 30 548 B
   + ok. 25% zapasu na nowy wariant fontu.
2. **Obrazy: 0 B** w `resource-summary:image:size` - ekran startowy nie ładuje
   obrazów; każdy obraz wymaga świadomego podniesienia progu nowym ADR-em,
   a nie cichego przejścia.
3. **Panel admina poza budżetem JS.** ADR-0094 i `check-bundle-size.mjs` dotyczą
   `apps/web`; admin to narzędzie desktopowe organizatora. Osobny budżet admina
   wymaga nowego ADR-a z własnym progiem i pomiarem.
4. Wartości progów żyją w `tests/lighthouse/budgets.json` i są egzekwowane
   w `tests/lighthouse/lighthouserc.json`; zmiana progu = zmiana pliku + nowy ADR.

## Konsekwencje

### Pozytywne

- Budżety fontów i obrazów mogą zawieść, czyli faktycznie chronią ekran startowy.
- Progi wynikają z pomiaru w CI, a nie z zgadywania; 25% zapasu pokrywa nowy
  wariant fontu bez przepuszczania regresji o rząd wielkości.
- Jawna decyzja o adminie zamiast milczącego braku budżetu w dokumentacji.

### Negatywne / koszty

- Nowy obraz na bramkowanej stronie (nawet ikona) wyczerpuje budżet i wymaga
  świadomej zmiany progu z ADR-em.
- Brak budżetu admina: regresję startu panelu wychwyci dopiero przyszły ADR.
- Pomiar dotyczy statycznego shella bez API - nie chroni wydajności zalogowanego
  planu z danymi (pozostaje w #393).

### Neutralne

- Budżety mierzą `transferSize` (bajty transferu), nie rozmiar rozpakowanego pliku.
- Asercja `resource-summary:image:size` wymaga wiersza `image` w raporcie
  (Lighthouse raportuje go także przy 0 B); zniknięcie wiersza czerwieni bramkę
  komunikatem `auditRan`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić 400 kB / 300 kB | Progi o rząd wielkości większe od pomiaru nigdy nie zawiodą - bramka bez wartości. |
| Obrazy z zapasem np. 8 kB | Brak podstawy w pomiarze (0 B); zapas chowa regresję zamiast jej nie dopuścić. |
| Egzekwować 275 kB (ADR-0094) dla admina | Start JS admina to ok. 629 kB; próg wymagałby wycięcia funkcji panelu. |
| Osobny budżet admina w tym PR | Wymaga progu i pomiaru per trasa panelu - osobna decyzja i zadanie. |

## Powiązane

- Issues: #393
- Dokumentacja: [`docs/architecture/wydajnosc.md`](../architecture/wydajnosc.md), [`tests/lighthouse/`](../../tests/lighthouse/), [ADR-0094](0094-budzet-initial-js-275-kb.md)
