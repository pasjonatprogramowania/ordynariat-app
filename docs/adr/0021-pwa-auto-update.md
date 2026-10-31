# ADR-0021: Automatyczna aktualizacja PWA w tle

- **Status:** Zatwierdzony
- **Data:** 2026-10-31
- **Decydenci:** właściciel produktu (zgoda w rozmowie), agent implementujący
- **Dotyczy:** `apps/web/vite.config.ts`, `apps/web/src/pwa/sw.ts`, `apps/web/src/App.vue`

## Kontekst

Dotychczas nowy service worker czekał na decyzję użytkownika, a aplikacja
pokazywała banner „Dostępna nowa wersja aplikacji" z przyciskami Odśwież/Później
(ADR-0005 § 5). Użytkownicy w terenie nie powinni podejmować decyzji
technicznych; banner zasłaniał treść i wymagał zrozumienia pojęcia aktualizacji.

## Decyzja

Przechodzimy na `registerType: 'autoUpdate'` oraz `skipWaiting()` +
`clients.claim()` w service workerze. Nowa wersja instaluje się i przejmuje
kontrolę w tle; bieżąca karta kończy pracę na starych assetach, a kolejne
odwiedzenie strony ładuje nowe. Usuwamy banner aktualizacji z UI.

## Konsekwencje

### Pozytywne

- Brak przymusu decyzji i blokującego paska w interfejsie.
- Użytkownik zawsze dostaje poprawki bezpieczeństwa przy następnym wejściu.

### Negatywne / koszty

- Użytkownik nie widzi momentu aktualizacji; ewentualne zmiany w układzie
  pojawiają się bez zapowiedzi.
- Osłabia zasadę z ADR-0005 § 5 — ten ADR ją zastępuje w zakresie aktualizacji.

## Rozważone alternatywy

- **Pozostawienie promptu** — odrzucone: dodatkowa decyzja dla użytkownika
  nietechnicznego i zasłonięta treść.
- **Wymuszone przeładowanie strony po instalacji** — odrzucone: przerywa
  wypełniany formularz i pracę offline.

## Powiązane

- [ADR-0005](0005-pwa-offline-first.md) — strategia PWA i cache.
