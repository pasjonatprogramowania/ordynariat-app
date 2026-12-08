# AT-03 — Bramka wydajności pokrywa tylko `/plan`; T-16 jest wyłączony

- **Priorytet:** P1
- **Warstwa:** web, admin, wydajność, ci
- **Etykiety:** `faza:4-pwa-wydajnosc`, `faza:6-testy`, `warstwa:jakosc`, `rozmiar:L`
- **Powiązane:** #368 (optymalizacja wydajności), #338 (audyt nadrzędny)

## Problem

Dokumentacja i nagłówek testu T-16 obiecują pomiar trzech tras krytycznych,
artefakt JSON i blokadę merge przy regresji LCP. W rzeczywistości:

1. `tests/e2e/performance.spec.ts` ma `test.skip(true, ...)` na poziomie pliku —
   **wszystkie** pomiary w prawdziwej przeglądarce są wyłączone.
2. Lighthouse CI mierzy **tylko `/plan`** (`lighthouserc.json:6`), więc
   `/logowanie`, `/śpiewnik`, `/mapa` i panel admina nie mają żadnej bramki
   wydajności.
3. Ciężkie chunki ładowane poza `/plan` (Leaflet 48,6 kB, svguitar 69,9 kB)
   nie są mierzone na trasach, na których faktycznie się ładują.
4. `tests/lighthouse/budgets.json` deklaruje budżety fontów i obrazów, ale
   żaden skrypt ich nie czyta; `lighthouserc.json` egzekwuje tylko
   `script`, `stylesheet` i `total`.
5. `check-bundle-size.mjs` sprawdza wyłącznie `apps/web/dist`; admin jest
   budowany i publikowany jako artefakt, ale bez budżetu.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `tests/e2e/performance.spec.ts:2-6,12-15` | Opis T-16 (3 trasy, JSON, blokada) i `test.skip(true, ...)`. |
| `tests/lighthouse/lighthouserc.json:6` | `"url": ["http://localhost:4173/plan"]`. |
| `tests/lighthouse/lighthouserc.json:14-22` | Asercje tylko performance/LCP/CLS/TTI/TBT/script/stylesheet/total. |
| `tests/lighthouse/budgets.json` | `fontsBytes`, `imagesBytes`, `initialJsBytes` — brak konsumenta. |
| `docs/architecture/wydajnosc.md:61-86` | Tabela budżetów; fonty i obrazy oznaczone w tym PR jako `[PLANOWANE]` (`wydajnosc.md:73-74,83-85`) — progi z `budgets.json` nadal nie są egzekwowane w `lighthouserc.json`. |
| `.github/workflows/ci.yml:161-164` | Budżet initial JS tylko dla `apps/web/dist`; brak Lighthouse dla admina. |
| `docs/architecture/wydajnosc.md:131-132` | Leaflet i svguitar ładowane tylko na `/mapa` i widoku pieśni. |

## Zakres

- [ ] Zdecydować jedną drogę: **włączyć T-16** w osobnym jobie (Chromium,
      3 trasy, mediana, artefakt JSON) albo **usunąć martwy test** i poprawić
      dokumentację. Nie zostawiać `test.skip(true)` udającego pokrycie.
- [ ] Rozszerzyć Lighthouse na co najmniej `/logowanie`, `/plan`, `/śpiewnik`
      (i `/mapa`, jeśli czas joba pozwoli), z mediana i osobnymi asercjami.
- [ ] Dodać asercje `resource-summary:font:size` i `resource-summary:image:size`
      albo usunąć te budżety z `budgets.json` i dokumentacji.
- [ ] Zdecydować, czy panel admina ma budżet: jeśli tak, dodać build admina do
      `check-bundle-size` i osobny LHCI; jeśli nie, wpisać wyłączenie do ADR.
- [ ] Zadbać o czas CI: 5 przebiegów na trasę to 5× więcej pracy; użyć
      dedykowanego joba albo mniejszej liczby przebiegów dla tras pomocniczych.

## Kryteria akceptacji

- [ ] Każdy budżet z dokumentacji ma wykonawcę w CI albo jest jawnie wyłączony
      z uzasadnieniem.
- [ ] Regresja na `/śpiewnik` lub `/mapa` (np. przypadkowy import ciężkiego
      chunku) czerwieni bramkę.
- [ ] Dokumentacja `wydajnosc.md` zgadza się z konfiguracją 1:1.
- [ ] Job mieści się w limicie czasu i jest stabilny (mediana, rozgrzewka).

## Ryzyka

- Więcej tras = większa wariancja; bez mediany i rozgrzewki pojawią się
  fałszywe czerwone wyniki.
- Lighthouse mierzy tylko zasoby załadowane na danej trasie; ciężkie chunki
  wywoływane dopiero po interakcji mogą wymagać scenariusza E2E, nie LHCI.

## Jak sprawdzić

```powershell
rg -n "test.skip\\(true|url|resource-summary|fontsBytes|imagesBytes" tests/e2e/performance.spec.ts tests/lighthouse
node scripts/check-bundle-size.mjs apps/web/dist
```
