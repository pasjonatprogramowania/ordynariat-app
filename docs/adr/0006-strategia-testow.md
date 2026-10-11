# ADR-0006: Piramida testów i narzędzia

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/*`, `packages/*`, `tests/*`, `.github/workflows`

## Kontekst

Prototyp ma testy w postaci trzech skryptów Node (`check-chords.mjs`, `check-mock.mjs`)
uruchamianych przez `npm test`. To wystarczyło, żeby pilnować jednego niezmiennika
(każdy akord z pieśni ma wpis w słowniku). Nie wystarczy dla systemu, w którym:

- błąd w regule dostępu oznacza, że **pielgrzym jednej pielgrzymki widzi dane innej**,
- błąd w przepływie OTP oznacza, że **nikt nie może się zalogować**,
- błąd w mapowaniu danych z bazy psuje **cały ekran** (a użytkownik jest w terenie bez internetu),
- wdrożenie dotyczy **danych osobowych**, więc musi być powtarzalne i weryfikowalne.

Repozytorium ma być rozwijane przez juniora i agentów AI — testy są tu także
**specyfikacją wykonawczą**: opisują, co ma robić kod, zanim ten kod powstanie.
Bez testów agent nie ma sygnału zwrotnego i „poprawia" kod, dopóki nie przestanie
rzucać błędów, nie wiedząc, czy zachowanie jest poprawne.

## Decyzja

**Przyjmujemy piramidę testów z czterema poziomami i jawnie przypisanymi narzędziami.**

| Poziom | Udział | Narzędzie | Co testuje | Czas |
| --- | --- | --- | --- | --- |
| 1. Jednostkowe | ~60% | **Vitest** | funkcje czyste, walidacje (zod), mapowania DTO, kompozycje, store'y Pinia, komponenty w izolacji (`@vue/test-utils`) | < 10 s |
| 2. Integracyjne (backend) | ~20% | **Vitest + PocketBase w kontenerze** | reguły dostępu, migracje, przepływ OTP, unikalność, kaskady | < 2 min |
| 3. Komponentowe / kontraktowe | ~10% | **Vitest + MSW** (mock service worker) | kontrakty `packages/api-client` ↔ API, obsługa błędów i timeoutów, stany offline | < 30 s |
| 4. E2E | ~10% | **Playwright** (Chromium + WebKit na mobile) | ścieżki użytkownika: logowanie OTP, zapis na pielgrzymkę, podgląd uczestników w adminie, praca offline | < 10 min |

Zasady wiążące:

1. **TDD dla logiki domenowej.** Każda funkcja w `packages/shared` (walidacja, mapowanie,
   obliczenia) powstaje z testem, który najpierw **failuje**. Wyjątek: eksperymenty
   i prototypy w `legacy/`.
2. **Test reguł dostępu jest obowiązkowy** dla każdej nowej kolekcji. Test „negatywny"
   (użytkownik A nie widzi rekordu użytkownika B) jest ważniejszy niż pozytywny.
3. **Testy nie dotykają prawdziwego SMTP.** Wysyłka e-maili jest za interfejsem
   (`Mailer`), w testach podstawiamy implementację zapisującą wiadomości do tablicy.
   Test OTP sprawdza, że kod został zapisany i że **nie wygasa przed czasem**.
4. **`data-testid` zamiast selektorów CSS** w testach E2E — zmiana stylu nie może
   psuć testu.
5. **Zakaz `sleep`/`waitForTimeout`** w testach E2E. Czekamy na warunek
   (`expect(...).toBeVisible()`), nie na zegar.
6. **Próg pokrycia: 70% linii dla `packages/shared` i `apps/api/hooks`**, mierzony w CI.
   Dla widoków Vue próg nie jest wymagany (mierzenie pokrycia szablonów jest mylące),
   ale każdy nowy widok musi mieć test E2E ścieżki głównej.
7. **Testy wydajnościowe** (Lighthouse CI) i **testy dostępności** (`axe-core` w E2E)
   są częścią bramki CI dla `apps/web` — z budżetem z [ADR-0005](0005-pwa-offline-first.md).
8. **Migracje są testowane** — test wstaje z pustej bazy, uruchamia wszystkie migracje
   i sprawdza oczekiwany kształt kolekcji. Migracja, która nie przechodzi na czystej
   bazie, blokuje merge.
9. **Nazewnictwo:** testy w katalogu `__tests__` obok kodu lub w `*.spec.ts`;
   pliki E2E w `tests/e2e/`; pomocnicze fabryki danych w `tests/factories/`.
10. **Każdy test musi umieć failować.** Zakaz asercji typu `expect(true).toBe(true)`
    i testów, które przechodzą przy wyłączonej funkcjonalności.

## Konsekwencje

### Pozytywne

- Regresja w regułach dostępu jest wykrywana w CI, nie przez organizatora pielgrzymki.
- Testy stanowią specyfikację dla agentów AI — jasny cel i sygnał zwrotny.
- Playwright na WebKit łapie problemy specyficzne dla iPhone'ów, których używa
  większość użytkowników.
- Jeden runner (Vitest) dla trzech pierwszych poziomów → jedna konfiguracja, jeden raport.

### Negatywne / koszty

- E2E z kontenerem PocketBase wydłuża CI (pełny przebieg ~10 min). Mitygacja:
  równoległe joby, uruchamianie pełnego E2E tylko na PR do `master` i na `master`,
  a na PR-ach roboczych — smoke (2-3 scenariusze).
- Utrzymanie fabryk danych i mocków to realna praca. Mitygacja: fabryki w jednym miejscu,
  generowanie danych losowych z ziarnem.
- Playwright w kontenerze CI wymaga obrazu z przeglądarkami (~1 GB). Akceptujemy.

### Neutralne

- Pokrycie mierzymy, ale **nie jest ono celem samym w sobie** — decyduje o nim
  jakość testów negatywnych.
- Testy jednostkowe nie uruchamiają Dockera; tylko poziom 2 i 4 tego wymagają.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Jest** zamiast Vitest | Vitest dzieli konfigurację z Vite (którego już używamy), jest szybszy i nie wymaga `ts-jest`/Babel. Jest to dodatkowa konfiguracja bez zysku. |
| **Cypress** zamiast Playwright | Playwright ma lepsze wsparcie wielu przeglądarek (w tym WebKit), szybszy runner równoległy i wbudowane API do testowania offline oraz PWA. Cypress jest cięższy w CI. |
| Tylko testy E2E | Wolne, niestabilne, nie wskazują miejsca błędu; piramida jest tańsza w utrzymaniu. |
| Tylko testy jednostkowe | Nie wykryją błędów w migracjach, regułach dostępu ani integracji z API — czyli dokładnie tam, gdzie błędy są najdroższe. |
| Testcontainers zamiast `docker compose` w CI | Wymaga uprawnień do gniazda Dockera i dodatkowej biblioteki; `docker compose` w GitHub Actions działa natywnie i jest tym samym, czego używa produkcja. |
| Brak testów dostępności | Aplikacja dla starszych użytkowników bez testów a11y to gwarantowany regres; `axe-core` w Playwright to jedna linia konfiguracji. |

## Powiązane

- [ADR-0009](0009-cicd-github-actions.md) — testy jako bramka CI
- [ADR-0005](0005-pwa-offline-first.md) — budżety wydajnościowe
- Issues: `T-01`..`T-18`
