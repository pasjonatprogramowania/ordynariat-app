# ADR-0018: Proweniencja treści śpiewnika i modlitw

- **Status:** Zatwierdzony
- **Data:** 2026-10-25
- **Decydenci:** zespół Ordynariat App (decyzja delegowana przez właściciela repo w rozmowie 2026-10-25; do potwierdzenia w review PR)
- **Dotyczy:** [#156](https://github.com/pasjonatprogramowania/ordynariat-app/issues/156), `docs/architecture/model-danych.md` § 3.5–3.6, `apps/api/content/catalog.json`

## Kontekst

Aplikacja pielgrzyma czyta pieśni i modlitwy z PocketBase, a `is_published` jest
jedyną bramką publikacji. Model nie przechowuje źródła, licencji, autora tekstu
ani melodii, daty weryfikacji i osoby weryfikującej. W efekcie nie da się ani
udowodnić legalności publikacji, ani odtworzyć, z którego wydania pochodzi tekst.

Issue #156 wymaga, żeby każda treść miała źródło, status prawny, autora i
weryfikację, a publikacja była technicznie niemożliwa bez tych danych. Wymaganie
„recenzja dwóch osób” oznacza, że `verified_by` może wypełnić wyłącznie człowiek;
agent AI może przepisać tekst ze wskazanego źródła i przygotować rejestr, ale nie
może być źródłem tekstu ani osobą weryfikującą.

Ograniczenia:

- PocketBase 0.40.5 nie ma wspólnego modelu metadanych treści; reguły dostępu są
  filtrami tekstowymi i nie wykonują dowolnego kodu.
- Nie dodajemy nowej zależności (AGENTS.md § 7); walidator i import mają używać
  standardowej biblioteki Node.
- Publikacja nie może zależeć wyłącznie od walidacji w kliencie, bo panel
  organizatora i API można wywołać z pominięciem UI.
- Obecny seed jest demonstracyjny: 5 pieśni i 5 modlitw bez autorów i licencji.

## Decyzja

Przyjmujemy, że **proweniencja jest częścią rekordu treści**, a nie osobną
kolekcją ani wyłącznie plikiem w repozytorium.

1. Kolekcje `songs` i `prayers` dostają ten sam zestaw pól proweniencji:
   `author_text`, `author_music`, `translator`, `arrangement`, `death_dates`,
   `source_name`, `source_url`, `source_page`, `source_accessed_at`,
   `second_source_name`, `second_source_url`, `license_status`, `license_code`,
   `license_url`, `attribution`, `verified_at`, `verified_by`,
   `verification_note`.
2. `license_status` przyjmuje dokładnie wartości: `public_domain`, `cc_by`,
   `cc_by_sa`, `cc_by_nd`, `permission`, `licensed`, `unknown`, `forbidden`.
   Brak wartości lub `unknown`/`forbidden` **nigdy** nie przechodzi bramki
   publikacji.
3. Bramka publikacji jest w regule dostępu PocketBase, nie tylko w aplikacji.
   Rekord jest publicznie widoczny, gdy:
   - pielgrzymka ma `status = "published"` i rekord ma `is_published = true`,
   - `license_status` jest jedną z wartości dozwolonych,
   - `source_name`, `source_url`, `source_accessed_at`, `verified_at`,
     `verified_by` są niepuste,
   - dla `public_domain` niepuste jest `death_dates`,
   - dla `cc_by`, `cc_by_sa`, `cc_by_nd` niepuste są `attribution` i
     `license_url`.
4. `public_domain` wymaga dat śmierci **wszystkich** chronionych elementów
   (tekst, melodia, tłumaczenie, opracowanie). Dla utworów anonimowych lub
   tradycyjnych, dla których nie istnieje autor, `death_dates` przyjmuje zapis
   `autor nieznany; wyd. <rok>` i wymaga recenzji prawnej. Sam zapis „tradycyjna”
   nie jest dowodem domeny publicznej.
5. `verified_at` i `verified_by` oznaczają **drugą osobę** (recenzenta), nie
   autora wpisu. `verification_note` zawiera co najmniej drugie źródło tekstu
   albo numer dokumentu zgody oraz odnotowane różnice między wydaniami.
6. Źródłem prawdy dla redakcji jest `apps/api/content/catalog.json`. Plik zawiera
   treść i pełny zestaw metadanych, jest walidowany przez `npm run content:validate`
   i importowany przez `npm run content:import`. Baza dostaje tylko pola z pkt 1;
   pełny rejestr (w tym drugie źródło i notatki) zostaje w repozytorium.
7. Import domyślnie działa w trybie `--dry-run`; zapis następuje wyłącznie z
   `--write`. Walidacja całego pliku odbywa się przed pierwszym zapisem, więc
   jeden błędny rekord nie zostawia połowy danych.
8. Migracja `1751000700_content_provenance.js` dodaje pola i zaostrza reguły.
   Istniejące rekordy dostają `license_status = 'unknown'` i
   `is_published = false`; seed nie publikuje treści demonstracyjnych.
9. Rollback migracji usuwa pola proweniencji i przywraca poprzednie reguły
   (`(pilgrimage.status = "published" && is_published = true) || ADMIN`).
10. AI może porządkować, przepisywać z podanego źródła i wypełniać pola
    techniczne. AI **nie** może być autorem tekstu, nie może zgadywać akordów
    z tekstu i nie może wypełniać `verified_by`.

## Konsekwencje

### Pozytywne

- Publikacja treści bez źródła i licencji jest technicznie niemożliwa, także
  przez bezpośrednie wywołanie API.
- Rejestr w repozytorium jest recenzowalny w PR, a baza nie duplikuje całej
  historii redakcyjnej.
- Jedna reguła bramki dla pieśni i modlitw; ten sam walidator działa w CI i w
  imporcie.
- Brak nowych zależności i brak zmian w modelu relacji.

### Negatywne / koszty

- `songs` i `prayers` zyskują 18 kolumn każde; migracja jest większa niż zwykle.
- Seed demonstracyjny traci publikowane treści do czasu importu zweryfikowanych
  rekordów; demo może świecić pustym śpiewnikiem.
- Panel organizatora musi pokazywać powód blokady publikacji; bez tego
  organizator dostanie 403 bez wyjaśnienia.
- Reguła dostępu jest długa i trzeba ją utrzymywać w dwóch miejscach: migracja
  i `expected-schema.json` (generowany bramką).

### Neutralne

- `CACHE_SCHEMA_VERSION` rośnie z 1 do 2: stare wpisy localStorage (sprzed
  bramki publikacji) są unieważniane, więc klient nie pokaże treści wycofanej
  z bazy tylko dlatego, że leżała w cache.
- `source_url` i `license_url` wymagają schematu `http(s)`; PocketBase waliduje
  typ `url`, a walidator dodatkowo sprawdza protokół.
- `source_accessed_at`, `verified_at` są typu `date` (PocketBase serializuje je
  jako znacznik czasu); walidator przyjmuje datę ISO `RRRR-MM-DD`.
- Drugie źródło jest opcjonalne w bazie, ale wymagane przez procedurę redakcyjną
  w `verification_note`; bramka techniczna nie może sprawdzić treści notatki.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobna kolekcja `content_sources` z relacją | Reguła dostępu musiałaby przechodzić przez relację, a wiele źródeł na rekord komplikuje gate i import. Większa złożoność niż 18 kolumn. |
| Jedno pole JSON `provenance` | PocketBase nie daje w regułach dostępu pewnego dostępu do zagnieżdżonych pól JSON; gate byłby tylko w aplikacji, czyli do obejścia. |
| Tylko walidacja w kliencie/administratorze | API i panel można wywołać bez UI; wymaganie „nie da się opublikować” nie byłoby spełnione. |
| Rejestr tylko w CSV poza bazą | Baza nie miałaby danych do bramki ani do stopki „Źródło: …” w UI. |
| Nowa zależność do walidacji (np. ajv) | Zod jest już w `packages/shared`, a skrypty Node mogą użyć prostych funkcji; nowa zależność nic nie wnosi. |

## Powiązane

- Issues: #156
- Dokumentacja: `docs/architecture/model-danych.md` § 3.5–3.6,
  `docs/architecture/reguly-dostepu.md`, `apps/api/content/README.md`
- ADR: [0006](0006-strategia-testow.md), [0010](0010-lokalizacja-bezpieczenstwo-danych.md),
  [0014](0014-kontrakt-warstwy-danych.md), [0015](0015-quasar-zamiast-vuetify.md)
