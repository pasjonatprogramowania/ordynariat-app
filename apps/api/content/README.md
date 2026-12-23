# Rejestr treści (proweniencja) — ADR-0018 / issue #156

`catalog.json` jest **redakcyjnym źródłem prawdy** o pieśniach i modlitwach:
zawiera treść, autora tekstu i melodii, źródło, status prawny, recenzenta i
notatkę weryfikacyjną. Baza PocketBase dostaje tylko pola proweniencji opisane
w ADR-0018; pełna historia redakcyjna zostaje w repozytorium i jest recenzowana
w PR.

## Zasada nadrzędna

**Brak podstawy prawnej = brak publikacji.** Lepiej opublikować mniej treści,
ale każdą z kompletnym źródłem i recenzją, niż 200 pieśni o nieustalonym statusie.

## Decyzja właściciela repo (2026-10-26)

30 pieśni z wydania Mioduszewskiego 1838 ma status `public_domain`, komplet źródeł
i daty śmierci, więc zostały **opublikowane decyzją właściciela repo** mimo braku
niezależnego drugiego źródła i akordów. Wpis w `verification_note` każdej pieśni
mówi wprost, że recenzja merytoryczna i akordy są do uzupełnienia. 5 pieśni i 5
modlitw z prototypu pozostaje `unknown`/`blocked` — ich prawa są nieustalone.

## Jak dodać pieśń lub modlitwę

1. Uzupełnij rekord w `catalog.json` (schemat poniżej).
2. Uruchom `npm run content:validate` — walidator sprawdzi m.in. źródło, licencję,
   daty śmierci, HTML w modlitwie i symbole akordów.
3. Uruchom `npm run content:import -- --file apps/api/content/catalog.json`
   (dry-run) i przejrzyj raport.
4. Zapis: `npm run content:import -- --file apps/api/content/catalog.json --write`
   (wymaga `PB_URL`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`).
5. Import jest idempotentny: klucz naturalny to `(pielgrzymka, slug)`.

Import z `--write` jest all-or-nothing: najpierw sprawdza wszystkie rekordy, a przy błędzie zapisu cofa zmiany (usuwa utworzone rekordy, przywraca poprzednie wartości zaktualizowanych) i kończy się kodem 1. Jeden błędny rekord oznacza zero zmian. Wyjątek: gdy serwer przestanie odpowiadać także przy cofaniu, skrypt wypisze kolekcję i id rekordów, które zostały zmienione; przywróć je z kopii zapasowej albo popraw w panelu.

Rekord bez `verified_at` i `verified_by` pozostaje `is_published = false`.
`verified_by` wpisuje **człowiek** — recenzent, nie autor wpisu i nie agent AI.

## Pola wymagane

| Pole                                                             | Znaczenie                                                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `item_type`                                                      | `song` albo `prayer`                                                                               |
| `pilgrimage_slug`                                                | slug pielgrzymki, do której trafia treść                                                           |
| `slug`, `title`, `category`                                      | identyfikacja i porządek w UI                                                                      |
| `source_name`, `source_url`, `source_page`, `source_accessed_at` | skąd przepisano tekst                                                                              |
| `second_source_name`, `second_source_url`                        | niezależne źródło tekstu (procedura recenzji)                                                      |
| `author_text`, `author_music`, `translator`, `arrangement`       | autorzy wszystkich chronionych elementów                                                           |
| `death_dates`                                                    | daty śmierci albo `autor nieznany; wyd. <rok>`                                                     |
| `license_status`                                                 | `public_domain`, `cc_by`, `cc_by_sa`, `cc_by_nd`, `permission`, `licensed`, `unknown`, `forbidden` |
| `license_code`, `license_url`, `attribution`                     | wymagane dla licencji CC i zgód                                                                    |
| `verified_at`, `verified_by`, `verification_note`                | recenzja drugiej osoby i jej notatka                                                               |
| `review_status`                                                  | `pending`, `approved` albo `blocked`                                                               |
| `is_published`                                                   | `true` tylko po recenzji i spełnieniu bramki                                                       |

Pieśń ma dodatkowo `lines: [{ text, chords }]`; pusta linia `text` oznacza
przerwę między zwrotkami. Modlitwa ma `body` — czysty tekst, bez HTML.

## Checklista prawna

| Typ treści      | Podstawa publikacji                                                             | Co musi być zapisane                                                                                |
| --------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Pieśń — tekst   | domena publiczna (autorzy zmarli > 70 lat temu), licencja CC albo pisemna zgoda | `death_dates` dla tekstu, melodii, tłumaczenia i opracowania; `license_*`/`attribution` dla CC      |
| Pieśń — melodia | jw.                                                                             | `author_music`, `death_dates`                                                                       |
| Pieśń — akordy  | własne opracowanie zweryfikowane przez gitarzystę                               | `verified_by`, `verified_at`, `verification_note`; każdy symbol w `apps/web/src/assets/chords.json` |
| Modlitwa        | tekst KEP/Watykan z pisemną zgodą albo domena publiczna                         | `source_name`, `source_page`, `license_status`, numer uchwały w `license_code`/`verification_note`  |
| Cytat biblijny  | CC BY-SA 4.0 (Słowo Życia), CC BY-ND 4.0 (Święta Biblia) albo zgoda wydawcy     | `attribution`, `license_url`, wskazanie przekładu                                                   |
| Diagram chwytu  | generowany z własnych danych przez `svguitar` (MIT)                             | zakaz kopiowania diagramów z serwisów chwytów                                                       |

## Weryfikacja źródeł (stan 2026-10-25)

- **Mioduszewski 1838 — domena publiczna:** Kujawsko-Pomorska Biblioteka Cyfrowa
  oznacza to wydanie jako „Domena publiczna (Public domain)”
  (<https://kpbc.umk.pl/dlibra/publication/41825/edition/51916>); to samo wynika
  z metadanych Radomskiej Biblioteki Cyfrowej
  (<https://bc.radom.pl/dlibra/doccontent?id=23148>). Transkrypcja: Wikisource
  (`Indeks:Śpiewnik (Mioduszewski)`).
- **Bóg się rodzi:** autor tekstu Franciszek Karpiński (1741–1825), pieśń powstała
  przed 1792 r.; melodia tradycyjna, najstarszy zapis z przełomu XVIII/XIX w.
  Źródła: gov.pl (materiał MEiN), Biblioteka Piosenki
  (<https://bibliotekapiosenki.pl/Bog_sie_rodzi>), Wikipedia
  (<https://en.wikipedia.org/wiki/God_Is_Born>).
- **KEP — modlitwy ujednolicone:** uchwały 26/386/2020 i 28/386/2020 z 28.08.2020;
  tekst integralny opublikowany m.in. przez Archidiecezję Lubelską
  (<https://archidiecezjalubelska.pl/blog/ujednolicone-i-uzupelnione-brzmienie-wybranych-formul-modlitewnych/>).
  **Brak deklaracji licencji na publikację w aplikacji** — wymagana pisemna zgoda.

## Status źródeł (stan 2026-10-26)

| Źródło                                                                      | Status                                                                        | Uwagi                                                                                                                                 |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Mioduszewski, _Śpiewnik kościelny_, Kraków 1838 (Wikisource + skan Commons) | `public_domain` — **30 pieśni opublikowanych decyzją właściciela 2026-10-26** | Tekst przepisany z transkrypcji, skan tego samego wydania jako drugie źródło. Do uzupełnienia: niezależne źródło i akordy gitarzysty. |
| KEP — modlitwy ujednolicone (uchwały 26/386/2020 i 28/386/2020)             | `pending`                                                                     | Brak pisemnej zgody na publikację w aplikacji. Teksty nie są publikowane.                                                             |
| Watykan — modlitwy papieskie                                                | `pending`                                                                     | Prawa do tłumaczenia do ustalenia.                                                                                                    |
| `legacy/pielgrzym-vue/src/data/songs.json` i `prayers.json`                 | `unknown` / `blocked`                                                         | Treści demonstracyjne z prototypu; autorzy i licencje nieustalone. Nie publikować.                                                    |
| Giszowiec, Wywrota, Chords.pl, Ultimate Guitar, Rafał Piwowarczuk           | `rejected`                                                                    | Brak deklaracji licencji; kopiowanie wymaga pisemnej zgody.                                                                           |
| Biblia Tysiąclecia (Pallottinum)                                            | `pending`                                                                     | Warunki cytowania do ustalenia.                                                                                                       |
| eBible — Słowo Życia (CC BY-SA 4.0)                                         | `approved` dla cytatów                                                        | Wymagane attribution i share-alike.                                                                                                   |
| eBible — Święta Biblia (CC BY-ND 4.0)                                       | `approved` dla cytatów                                                        | Bez zmiany słów i interpunkcji.                                                                                                       |

## Procedura korekty i wycofania

1. Zmień rekord w `catalog.json` (nie w bazie przez panel).
2. `npm run content:validate`.
3. `npm run content:import -- --file apps/api/content/catalog.json` (dry-run).
4. `--write`.
5. Wycofanie: ustaw `is_published = false` (albo `license_status = forbidden`),
   powtórz import; bramka w bazie natychmiast ukryje rekord przed pielgrzymami.
6. Każda zmiana treści wymaga nowego `verified_at`/`verified_by` i notatki, jeśli
   zmienia się tekst, akordy albo źródło.

## Czego nie robimy

- Nie zakładamy, że „tradycyjna” lub „ludowa” oznacza domenę publiczną.
- Nie zgadujemy akordów z tekstu — akordy wynikają z melodii i sprawdza je muzyk.
- Nie publikujemy tekstów KEP bez zgody, nawet jeśli są dostępne w internecie.
- Nie dodajemy kolekcji `chords` do bazy.
- Nie kopiujemy tekstów, akordów ani diagramów z serwisów bez pisemnej zgody.
