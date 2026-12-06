# AT-04 — Baseline regresji LCP jest nieosiągalny i nieaktualny

- **Priorytet:** P2
- **Warstwa:** wydajność, ci
- **Etykiety:** `faza:4-pwa-wydajnosc`, `warstwa:jakosc`
- **Powiązane:** AT-03, #368, #338

## Problem

`tests/lighthouse/baseline.json` ma `lcpMs: 2500`, czyli dokładnie tyle, ile
wynosi twardy limit w `lighthouserc.json`. Reguła „regresja LCP > 15% względem
bazy blokuje merge” szuka więc wyniku **powyżej 2875 ms**, a wcześniej i tak
failuje asercja `largest-contentful-paint <= 2500`. Próg regresji jest
nieosiągalny — nigdy nie zadziała przed przekroczeniem budżetu.

Dodatkowo baseline jest zamrożony na `2026-10-25`, a dokumentacja podaje
rzeczywiste pomiary ok. **1090 ms**, nie 2500 ms. Lokalny przebieg z 2026-12-06
dał **LCP 1277 ms**, więc baseline jest ok. 2× zawyżony i nie chroni przed
stopniową regresją.

Ostatni problem: `report.mjs` porównuje `initialJsKb` policzone z
`resource-summary:script:size` (suma transferu **wszystkich** skryptów trasy,
212,9 kB), a nie z initial/start JS z manifestu (203,2 kB). Etykieta „initial JS”
wprowadza w błąd, a baseline `initialJsKb: 250` to budżet, nie pomiar.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `tests/lighthouse/baseline.json:2,6` | `lcpMs: 2500`, `initialJsKb: 250`, `measuredAt: 2026-10-25`. |
| `tests/lighthouse/lighthouserc.json:15-17` | Twardy limit LCP 2500 ms. |
| `tests/lighthouse/report.mjs:17,43-55` | Limit regresji 15% liczony od baseline. |
| `tests/lighthouse/report.mjs:20-31,75-80` | `initialJsKb` z sumy transferu skryptów, nie z manifestu. |
| `docs/architecture/wydajnosc.md:113-115` | Rzeczywiste wyniki LCP ≈ 1090 ms. |
| Lokalny przebieg 2026-12-06 | LCP 1277 ms, CLS 0,009, TBT 67 ms, start JS 203,2 kB; `report.mjs` pokazał „−48,9%” vs baseline. |

## Zakres

- [ ] Ustawić baseline z rzeczywistej mediany (np. 1277 ms dla `/plan`), a nie
      z budżetu; przy wielu trasach — baseline per trasa.
- [ ] Dodać procedurę aktualizacji baseline (skrypt albo krok w PR) i datę
      ważności; baseline starszy niż np. 90 dni ma ostrzegać albo failować.
- [ ] Ujednolicić metrykę JS: albo liczyć initial/start JS z manifestu
      (`check-bundle-size.mjs`), albo zmienić nazwę na „total script transfer”
      i nie porównywać jej z budżetem initial.
- [ ] Dodać test jednostkowy: baseline 1300 ms, wynik 1560 ms (+20%) → kod 1;
      wynik 1365 ms (+5%) → kod 0.
- [ ] Upewnić się, że baseline jest aktualizowany w tym samym PR, co świadoma
      zmiana progów (ADR).

## Kryteria akceptacji

- [ ] Regresja +20% względem realistycznego baseline failuje, zanim przekroczy
      twardy budżet.
- [ ] Baseline nie jest starszy niż ustalony limit albo CI to sygnalizuje.
- [ ] Etykiety metryk w raporcie odpowiadają temu, co faktycznie mierzą.
- [ ] Dokumentacja opisuje, jak i kiedy aktualizować baseline.

## Ryzyka

- Pojedynczy pomiar jest niestabilny; baseline musi być medianą z 5 przebiegów.
- Zbyt ciasny baseline (np. 1100 ms) może dawać fałszywe czerwone wyniki na
  wolniejszym runnerze; dlatego próg 15% i mediana, nie pojedynczy przebieg.

## Jak sprawdzić

```powershell
node tests/lighthouse/report.mjs
node -e "const b=require('./tests/lighthouse/baseline.json');console.log(b)"
npx lhci autorun --config tests/lighthouse/lighthouserc.json
```
