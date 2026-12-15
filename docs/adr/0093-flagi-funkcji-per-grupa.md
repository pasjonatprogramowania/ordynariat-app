# ADR-0093: Flagi funkcji aplikacji per grupa (wyłączanie zakładek)

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** #469, #470, #471, #472, #473, [ADR-0041](0041-opiekun-grupy-jako-relacja.md), [ADR-0042](0042-rola-opiekuna-grupy.md), [ADR-0075](0075-dolny-pasek-kolejnosc-i-limit-7.md), [ADR-0090](0090-usuniecie-zapisane-offline-i-funkcje-aplikacji-dla-personelu.md)

## Kontekst

Organizator chce wyłączać wybrane funkcje aplikacji pielgrzyma (asystent AI, msza na żywo, tłumacz,
czat, nagrania, dysk, dokumenty) dla konkretnej grupy, np. gdy grupa nie korzysta z czatu albo
asystent ma być niedostępny dla grupy młodzieżowej. Dziś zakładki w `apps/web` są wspólne dla
wszystkich użytkowników pielgrzymki (rejestr `apps/web/src/app/navTabs.ts`).

Wymagania z #470:

- tylko administrator pielgrzymki (lub superadmin) zapisuje flagi; opiekun i pielgrzym nie;
- grupa A nie zmienia ustawień grupy B, admin jednej pielgrzymki nie zmienia grup innej;
- brak rekordu lub flagi = funkcja włączona;
- aplikacja działa offline z ostatnią znaną konfiguracją;
- audyt zmian bez danych osobowych.

Issue wskazuje dwa warianty: **A** — pole na `groups`, **B** — osobna kolekcja `group_features`.

## Decyzja

Przyjmujemy wariant **A**: pole `disabled_features` (select, wiele wartości) w kolekcji `groups`,
z listą **wyłączonych** funkcji. Pusta lista oznacza, że wszystkie funkcje są włączone.

1. **Rejestr funkcji.** `packages/shared/src/features.ts` eksportuje `APP_FEATURE_IDS` — identyfikatory
   równe `id` zakładek z `navTabs.ts` (nazwy tras): `asystent`, `msza`, `tlumacz`, `chat`, `nagrania`,
   `dysk`, `dokumenty` — oraz schemat zod `disabledFeaturesSchema`. Te same wartości są dozwolonymi
   wartościami pola w migracji `1751010000_group_disabled_features.js`. Nową funkcję dodaje się
   razem w rejestrze i nową migracją pola.
2. **Zakładki rdzeniowe** (`plan`, `modlitwy`, `spiewnik`, `mapa`, `aktualnosci`, `kontakt`,
   `moje-konto`, `zapis`, `opinia-anonimowa`) nie są w rejestrze, więc nie da się ich wyłączyć —
   PocketBase odrzuca nieznaną wartość pola select. Opinia anonimowa ma własny przełącznik ([ADR-0024](0024-anonimowy-feedback-i-zgloszenia.md)).
3. **Uprawnienia** pozostają regułami kolekcji `groups` (bez zmian w migracji):
   zapis (`updateRule`) — superadmin albo `admin` z `pilgrimage = assigned_pilgrimage`;
   opiekun i pielgrzym dostają odmowę. Odczyt (`listRule`/`viewRule`) — jak dla rekordu grupy:
   pielgrzym widzi grupy swojej opublikowanej pielgrzymki, opiekun tylko swoją grupę, admin grupy
   swojej pielgrzymki. Flagi nie są tajne: pielgrzym grupy A może odczytać flagi grupy B tej samej
   pielgrzymki, ale nie widzi grup innej pielgrzymki i nie zmienia żadnych.
4. **Audyt.** Zmianę flag przez admina zapisuje istniejący hook `accessLog.pb.js` jako akcję
   `update_group` w `access_logs` (id admina, id pielgrzymki, bez e-maili i bez treści zmian);
   czas ostatniej zmiany to `groups.updated`. Nie dodajemy osobnych pól audytu.
5. **Współbieżność.** Zapis flag idzie przez `GroupsRepository.updateDisabledFeatures`
   z `expectedUpdatedAt` (nagłówek `X-Expected-Updated-At`, hook `optimisticConcurrency.pb.js`).
6. **Egzekwowanie.** W pierwszym etapie (#472) aplikacja pielgrzyma ukrywa wyłączone zakładki
   (szuflada, dolny pasek, ustawienia paska) i przekierowuje deep linki na `/plan` z komunikatem.
   To ukrycie interfejsu, nie zabezpieczenie danych. Blokada po stronie API dla funkcji z własnym
   API (czat, nagrania, dysk, dokumenty, wyszukiwanie asystenta) to osobne zadanie (issue w #472).
7. **Offline.** Aplikacja pielgrzyma trzyma ostatnią znaną listę wyłączonych funkcji per grupa
   w `localStorage`; brak danych w cache = wszystkie funkcje włączone.

## Konsekwencje

### Pozytywne

- Minimalna zmiana: jedno pole w istniejącej kolekcji, reguły i audyt bez nowego kodu w API.
- Walidacja wartości po stronie serwera (pole select) — nie da się zapisać nieznanej funkcji ani
  wyłączyć zakładki rdzeniowej.
- Flagi przychodzą razem z rekordem grupy, który aplikacja i panel już pobierają i buforują.

### Negatywne / koszty

- Audyt nie mówi, którą funkcję zmieniono — tylko że admin zmienił grupę (`update_group`).
  Jeśli potrzebna będzie historia per funkcja, wariant B (kolekcja `group_features`) wymaga nowego ADR.
- Dodanie nowej wyłączalnej funkcji wymaga migracji (lista wartości pola select).
- Do czasu blokady w API użytkownik znający adresy endpointów może dalej użyć funkcji z API.

### Neutralne

- Ustawienia są per grupa; pielgrzym bez grupy i gość widzą wszystkie funkcje.
- Opiekun widzi flagi swojej grupy (odczyt rekordu grupy), ale ich nie zmienia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| B. Kolekcja `group_features` (group, feature, enabled, unikalny indeks) | Więcej reguł, migracji i zapytań (N rekordów na grupę) przy braku wymogu audytu per funkcja; wymaga osobnych testów reguł i synchronizacji offline |
| Pole JSON `disabled_features` | Brak walidacji wartości po stronie serwera — dowolny ciąg trafiłby do bazy, wyłączenie zakładki rdzeniowej zależałoby tylko od klienta |
| Lista **włączonych** funkcji | Nowa grupa i każda nowa funkcja wymagałyby wypełnienia listy; „brak danych = włączone” byłby trudniejszy do zachowania |
| Flagi per pielgrzymka zamiast per grupa | Nie spełnia wymagania z #469 (różne grupy tej samej pielgrzymki mają różne potrzeby) |

## Powiązane

- Issues: #469, #470, #471, #472, #473
- Dokumentacja: `docs/architecture/model-danych.md` (§ 3.3 `groups`), `docs/architecture/reguly-dostepu.md`
