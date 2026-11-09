# ADR-0045: Wyłączenie bramki RODO z GitHub Actions

- **Status:** Zatwierdzony
- **Data:** 2026-11-09
- **Decydenci:** właściciel produktu
- **Dotyczy:** `.github/workflows/ci.yml`, `tests/unit/check-rodo.test.mjs`, `scripts/check-rodo.mjs`
- **Zastępuje w części:** [ADR-0009](0009-cicd-github-actions.md) (zakres bramek CI)

## Kontekst

Job „Bramki repo" uruchamiał `node scripts/check-rodo.mjs` (R-01), a job
testów jednostkowych uruchamiał `tests/unit/check-rodo.test.mjs`. Właściciel
produktu uznał tę bramkę za niepotrzebną w Actions i polecił ją usunąć.

## Decyzja

1. Usuwamy krok „Rejestr RODO (R-01)" z `.github/workflows/ci.yml`.
2. Usuwamy `tests/unit/check-rodo.test.mjs` (nie jest już częścią CI).
3. Skrypt `scripts/check-rodo.mjs` **zostaje w repozytorium** do ręcznego
   uruchamiania; dokument `docs/architecture/rodo.md` i reguły dostępu nie
   zmieniają się.
4. Pozostałe bramki (migracje, logi/PII, reguły, sekrety, seed, wyjątki
   podatności, incydenty, kompatybilność migracji) zostają bez zmian.

## Konsekwencje

- Pozytywne: krótszy i prostszy job CI.
- Negatywne: CI nie wykryje już rozjazdu `rodo.md` z modelem danych —
  odpowiedzialność przenosi się na ręczne uruchomienie skryptu.
- Ryzyko: bez okresowego uruchamiania rejestr RODO może się zestarzeć;
  mitygacja: uruchamiać `node scripts/check-rodo.mjs` przed wydaniem.

## Rozważone alternatywy

- **Zostawienie bramki** — odrzucone przez właściciela produktu.
- **Uruchamianie skryptu tylko przy tagu/release** — odrzucone: wymaga
  osobnego wyzwalacza, a decyzja dotyczy Actions w ogóle.
