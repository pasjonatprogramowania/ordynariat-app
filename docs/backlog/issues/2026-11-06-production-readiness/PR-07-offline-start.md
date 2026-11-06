# PR-07 — Offline nie startuje z zapisanej pielgrzymki

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web, api-client
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `offline`, `bug`, `P1`

## Problem

Po restarcie bez sieci `pilgrimage.load()` wykonuje niecache'owane
`repos.pilgrimages.list()`, dostaje błąd, lista jest pusta, `active` = null i
`loadAll()` kończy się przed `library.load()`. Plan i punkty z `localStorage`
nie są wczytywane. Dodatkowo plan ma TTL 6 h i po dłuższym pobycie bez sieci
jest traktowany jak brak danych.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/app/appData.ts:44-52` | loadAll zależny od active |
| `apps/web/src/stores/pilgrimage.ts:52-59` | `list()` bez cache |
| `packages/api-client/src/repositories.ts:266-274` | brak `cachedResult` dla listy |
| `packages/api-client/src/cache.ts:21-30,49-60` | TTL 6 h, po TTL `null` |

**Pewność:** potwierdzone (kod); wymaga testu APK offline.

## Zakres

- [ ] Cache listy pielgrzymek lub fallback do zapisanego `activeId`/rekordu.
- [ ] Po TTL serwować dane jako stale z oznaczeniem, nie `null`.
- [ ] `loadAll()` ma kontynuować z cache, nawet gdy lista pielgrzymek jest
      niedostępna.
- [ ] Dodać test: restart offline → plan i wydarzenia widoczne.
- [ ] UI pokazuje „dane mogą być nieaktualne”.

## Kryteria akceptacji

- [ ] Aplikacja startuje offline z zapisaną pielgrzymką.
- [ ] Plan jest widoczny po >6 h bez sieci (stale).
- [ ] Po powrocie sieci dane się odświeżają.
- [ ] Testy jednostkowe/E2E.
