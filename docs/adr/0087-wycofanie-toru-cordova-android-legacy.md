# ADR-0087: Wycofanie i zamrożenie toru Android/Cordova (`[LEGACY]`)

- **Status:** Zastąpiony przez ADR-0112
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0032](0032-cordova-android.md), [ADR-0033](0033-android-audit.md), [ADR-0040](0040-push-fcm-cordova.md), `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/workflows/android-emulator.yml`, `src-cordova/`

## Kontekst

Głównym kanałem dostarczenia aplikacji pielgrzyma jest PWA (`apps/web`). Tor natywny Android/Cordova ([ADR-0032](0032-cordova-android.md), [ADR-0033](0033-android-audit.md)) został w workflowach CI/CD (`.github/workflows/ci.yml`, `release.yml`, `android-emulator.yml`) oznaczony jako `[LEGACY]` (cron wyłączony, buildy wyłącznie pomocnicze), a proponowany push FCM w Cordovie ([ADR-0040](0040-push-fcm-cordova.md)) nie został nigdy podpięty w aplikacji.

## Decyzja

Formalnie zastępujemy [ADR-0032](0032-cordova-android.md) i [ADR-0033](0033-android-audit.md) oraz potwierdzamy odrzucenie [ADR-0040](0040-push-fcm-cordova.md):

1. Jedynym aktywnie rozwijanym kanałem aplikacji pielgrzyma jest PWA (`apps/web`) z Web Push (`ADR-0012`).
2. Katalog `src-cordova/` oraz `scripts/build-mobile.mjs` pozostają w repozytorium w stanie zamrożonym (`[LEGACY]`), bez rozwijania nowych funkcji i zgodnie z ograniczeniami zmian z `AGENTS.md` § 4.3.
3. Niepodpięty martwy kod push FCM (`apps/web/src/pwa/cordovaPush.ts`) zostaje usunięty z kodu webowego (#497).

## Konsekwencje

### Pozytywne

- Indeks ADR uczciwie odzwierciedla stan CI/CD i priorytety produktu (brak tzw. „zombie ADR-ów”).
- Mniej martwego kodu w `apps/web/src/pwa/`.

### Negatywne / koszty

- Ewentualny powrót do dystrybucji przez sklep Google Play wymagałby nowej decyzji (nowy ADR) oraz przeglądu `src-cordova/` (lub innego wrappera jak TWA/Capacitor).

### Neutralne

- Katalog `src-cordova/` pozostaje nietknięty poza gałęzią `feat/android-cordova` (`AGENTS.md` § 4.3).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Natychmiastowe skasowanie `src-cordova/` i `scripts/build-mobile.mjs` | Naruszałoby zamrożenie `AGENTS.md` § 4.3 (zmiany w `src-cordova/` wyłącznie na dedykowanym branchu) |
| Pozostawienie ADR-0032/0033 jako aktywnych „Zatwierdzonych” | Wprowadzało w błąd co do wspieranego toru wydania i powodowało niejasność wokół `cordovaPush.ts` |

## Powiązane

- Issues: #497, #498, #476
- Dokumentacja: `AGENTS.md` § 4.3, `docs/architecture/adr-current-state.md`
