# AT-06 — Bramka PWA `check:pwa` nie jest uruchamiana w CI

- **Priorytet:** P2
- **Warstwa:** web, pwa, ci
- **Etykiety:** `faza:4-pwa-wydajnosc`, `warstwa:jakosc`
- **Powiązane:** #338, AT-03

## Problem

`npm run check:pwa` istnieje, a dokumentacja opisuje go jako bramkę budowy (krok CI
oznaczony w `wydajnosc.md:81` jako `[PLANOWANE]` — #398)
(precache musi zawierać JS, CSS i `woff2`). W `.github/workflows/ci.yml`
job `build` uruchamia tylko `npm run build` i `check-bundle-size.mjs`; kroku
`check:pwa` nie ma w żadnym workflow. Regresja precache — np. brak fontów
albo JS w manifeście — przejdzie CI, a użytkownik w trasie dostanie biały
ekran offline.

Lokalny przebieg 2026-12-06 przeszedł: „PWA OK: precache 131 plików
(JS: 81, CSS: 18, WOFF2: 16)”, więc skrypt jest gotowy; brakuje tylko
egzekwowania.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `package.json:60` | `"check:pwa": "node scripts/check-pwa-build.mjs"`. |
| `apps/web/package.json:14` | Ten sam skrypt w workspace web. |
| `docs/architecture/wydajnosc.md:81` | Wiersz precache oznaczony `[PLANOWANE] krok CI — #398`; w `ci.yml` brak kroku `check:pwa`. |
| `docs/architecture/wydajnosc.md:144-145` | Instrukcja `node scripts/check-pwa-build.mjs`. |
| `.github/workflows/ci.yml:161-164` | Po buildzie tylko `check-bundle-size.mjs`, bez `check:pwa`. |
| `rg -n "check:pwa|check-pwa" .github` | Brak trafień w workflow. |

## Zakres

- [ ] Dodać krok `npm run check:pwa` po `npm run build` w jobie `build`
      (albo w jobie `lighthouse`, który i tak pobiera `dist-web`).
- [ ] Upewnić się, że skrypt czyta właściwy katalog (`apps/web/dist`) i nie
      zależy od artefaktu innego joba.
- [ ] Dodać test negatywny skryptu: usuń wpis `woff2`/`js` z manifestu
      precache w fixture i potwierdź kod 1.
- [ ] Zaktualizować `docs/architecture/wydajnosc.md` tylko jeśli zmieni się
      miejsce uruchomienia.

## Kryteria akceptacji

- [ ] CI failuje, gdy precache nie zawiera JS, CSS albo `woff2`.
- [ ] Job `build` pozostaje zielony na `master`.
- [ ] Dokumentacja i workflow wskazują to samo polecenie.

## Ryzyka

- Skrypt może wymagać builda web przed adminem; kolejność w jobie `build`
  już to zapewnia (`npm run build` buduje workspace'y).
- Nie duplikować kosztownego builda — krok ma tylko czytać `dist`.

## Jak sprawdzić

```powershell
npm run build -w @ordynariat/web
npm run check:pwa
rg -n "check:pwa|check-pwa" .github/workflows package.json
```
