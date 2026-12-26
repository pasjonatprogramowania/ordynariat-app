# ADR-0147: Usunięcie katalogu `src-cordova` i budowania aplikacji Android

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Zweryfikowano z kodem:** 2026-12-26
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md), [ADR-0032](0032-cordova-android.md), [ADR-0033](0033-android-audit.md), `.github/workflows/ci.yml`, `.github/workflows/release.yml`

## Kontekst

[ADR-0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md) uznał aplikację Android za funkcję usuniętą, ale zostawił jej katalog i zadania CI. Nieużywany `package-lock.json` miał nadal zgłoszenia podatności Dependabota, a CI budowało artefakt, którego nikt nie wydaje.

## Decyzja

Przyjmujemy usunięcie katalogu `src-cordova/` razem z tym, co służyło tylko do jego budowania:

- skryptów `scripts/build-mobile.mjs` i `scripts/check-mobile-artifact.mjs` oraz poleceń `mobile:*` i `build:mobile`,
- zadań `android-build` (`ci.yml`) i `android-release` (`release.yml`) oraz workflow `android-emulator.yml`,
- testów tych skryptów i zadań.

Jedynym kanałem aplikacji pielgrzyma pozostaje `apps/web` (PWA i przeglądarka), zgodnie z ADR-0112.

## Konsekwencje

### Pozytywne

- Znika zestaw nieużywanych paczek i ich zgłoszenia podatności.
- Każdy PR i każde wydanie ma o jedno zadanie CI mniej.

### Negatywne / koszty

- Nie da się zbudować APK bez przywrócenia kodu z historii Gita (ostatni commit z katalogiem na `master`: `d0baebfb`; gałąź `feat/android-cordova` zostaje).

### Neutralne

- W `apps/web`, `apps/admin` i `packages/shared/src/cordova/` zostają gałęzie kodu dla WebView. W przeglądarce się nie wykonują; ich usunięcie to osobne zadanie, bo dotyka działającej aplikacji.
- Origin `https://localhost` w `apps/api/docker-entrypoint.sh` zostaje do tego samego zadania.
- Sekrety `ANDROID_*` w ustawieniach repozytorium, jeśli istnieją, usuwa właściciel.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Aktualizacja paczek w `src-cordova` | Praca nad kodem, którego nikt nie używa; zgłoszenia będą wracać. |
| Zamknięcie zgłoszeń bez zmian | Podatne paczki nadal instalowałoby zadanie wydania. |

## Powiązane

- Dokumentacja: `docs/architecture/operacje.md`, `docs/architecture/adr-current-state.md`
