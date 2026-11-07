# ADR-0037: Trasy mapy i wycofanie `map_points.distance_km`

- **Status:** Zatwierdzony
- **Data:** 2026-11-07
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/api/migrations/1751002400_map_routes.js`, `apps/api/hooks/mapRoutesValidate.pb.js`, `packages/shared` (typy, mapery, walidacja), `docs/architecture/model-danych.md`
- **Realizuje:** [ADR-0002](0002-backend-pocketbase.md) (model danych), [ADR-0013](0013-dostawca-kafelkow-mapy.md) (mapa), [ADR-0014](0014-kontrakt-warstwy-danych.md) (kontrakt warstwy danych), [ADR-0026](0026-przydzial-kont-do-pielgrzymki.md) (zakres pielgrzymki)

## Kontekst

Punkty mapy (`map_points`) nie wystarczają, żeby pokazać pielgrzymowi przebieg
dnia: potrzebna jest trasa łącząca dwa istniejące punkty (np. „kościół → kaplica").
Jednocześnie pole `map_points.distance_km` okazało się ślepą uliczką: odległość
jest własnością pary punktów (odcinka), nie pojedynczego punktu, a wartość była
wpisywana ręcznie przy imporcie seeda (`dist` „2,4 km" → liczba). Trzymanie jej
przy punkcie sugeruje UI, że liczba jest wiarygodna, choć nikt jej nie liczy ani
nie weryfikuje. Trzecia sprawa: `map_points.category` musi zostać wolnym tekstem
(własne typy organizatora, np. „kaplica"), bez zamiany na `select` w bazie —
zamknięty słownik zablokowałby organizatora, a synchronizacja słownika między
bazą, typami i locale to koszt bez pokrycia w wymaganiach (por. ADR-0014 § 2 pkt 4
dla wartości słownikowych, które słownikiem być muszą).

## Decyzja

Przyjmujemy trzy rozstrzygnięcia jako jedną zmianę modelu mapy:

1. **Nowa kolekcja `map_routes`** (typ `base`, per pielgrzymka): `pilgrimage`
   (relation → `pilgrimages`, required), `name` (text, required, max 160),
   `description` (text, optional, max 1000), `from` (relation → `map_points`,
   required), `to` (relation → `map_points`, required), `is_published` (bool),
   `sort_order` (number), `created`/`updated` (autodate). Reguły dostępu
   identyczne jak `map_points`: superadmin i admin właściwej pielgrzymki —
   pełny dostęp i zapis; przypisany pielgrzym (`user`) i konto demo — tylko
   opublikowane trasy przy opublikowanej pielgrzymce.
2. **Spójność trasy pilnuje hook serwera** (`mapRoutesValidate.pb.js`):
   `from != to`, oba punkty istnieją i należą do tej samej pielgrzymki co trasa.
   Formularz sprawdza tylko `from != to` (nie ma danych o punktach) — hook jest
   jedyną wiążącą walidacją, bo reguł API nie da się wyrazić porównaniem pól
   dwóch rekordów.
3. **`map_points.distance_km` jest przestarzałe**: kolumna zostaje w bazie
   (dane historyczne, brak migracji kasującej), ale kontrakt (`MapPoint`,
   mapery) oznacza je `@deprecated`, a nowy kod nie może go używać. Rekord
   z bazy nadal je przyjmuje (zod toleruje), żeby stare dane nie sypały
   walidacji. Usunięcie kolumny — osobna decyzja, gdy żaden klient jej nie czyta.
4. **`map_points.category` zostaje wolnym tekstem** (max 80). Bez `select`
   w bazie, bez słownika w typach.

## Konsekwencje

### Pozytywne

- Trasa jest jawna w modelu: UI rysuje odcinek między dwoma punktami zamiast
  zgadywać kolejność z `sort_order` punktów.
- Koniec z mylącą „odległością punktu": nowy kod nie widzi pola, stare dane
  nie psują walidacji.
- Organizator nazywa kategorie po swojemu bez czekania na zmianę słownika.

### Negatywne / koszty

- **Hook to nasz kod do utrzymania** — jak każdy hook JSVM (składnia goja,
  brak typów, testy tylko integracyjne przeciw kontenerowi).
- **`distanceKm` nadal istnieje w typie `MapPoint`** (jako `@deprecated`),
  bo usunięcie zepsułoby kompilację panelu i aplikacji pielgrzyma — pełne
  usunięcie wymaga osobnego zadania w obu aplikacjach.
- `CACHE_SCHEMA_VERSION` podniesione 3 → 4 (nowy kształt modelu kasuje stary cache).

### Neutralne

- `category` jako wolny tekst oznacza literówki w danych („Kaplica" vs „kaplica") —
  to koszt świadomy; grupowanie po kategorii w UI musi być odporne na warianty.
- Kolekcja `map_routes` jest cache'owalna jak `map_points` (treść pielgrzymki,
  dane nieosobowe, ADR-0014 § 6).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Trasa jako `JSON` (lista ID punktów) w `map_points` albo w `plan_days.route` | Pole tekstowe `route` już istnieje w `plan_days` i jest opisem słownym; upychanie relacji w JSON łamie reguły dostępu per rekord i uniemożliwia indeks. Jawna kolekcja z relacjami to jeden wzorzec z resztą modelu. |
| Odległość liczona w hooku (haversine z `lat`/`lng`) i zapisywana w trasie | Obliczenia w JSVM bez testów jednostkowych; odległość „w linii prostej" i tak kłamie w terenie (drogi, nie prosta). Nie liczymy — pokazujemy przebieg, nie kilometry. |
| Usunięcie kolumny `distance_km` migracją od razu | Migracja kasująca jest nieodwracalna bez backupu, a panel i aplikacja pielgrzyma pole jeszcze czytają. Najpierw wycofanie z kontraktu, potem usunięcie kolumny osobną decyzją. |
| `category` jako `select` z listą (parking, sklepy, ...) | Lista z AGENTS.md § 14 pkt 6 to wytyczne UI, nie słownik bazy; zamknięty select zablokowałby własne typy organizatora i wymagał synchronizacji baza ↔ typy ↔ locale przy każdej zmianie. |
| Walidacja spójności tylko w UI (bez hooka) | Klient jest niezaufany — zapis przez API ominąłby kontrolę, a błędna trasa (punkty z obcej pielgrzymki) przeciekałaby dane między pielgrzymkami (łamie model-danych § 4 zasadę 1). |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — model danych w PocketBase
- [ADR-0013](0013-dostawca-kafelkow-mapy.md) — mapa i punkty
- [ADR-0014](0014-kontrakt-warstwy-danych.md) — kontrakt `packages/shared`
- [ADR-0026](0026-przydzial-kont-do-pielgrzymki.md) — zakres pielgrzymki w regułach
- Dokumentacja: [`docs/architecture/model-danych.md`](../architecture/model-danych.md) § 3.9–3.10
- Migracja: `apps/api/migrations/1751002400_map_routes.js`
