# [Treści] Zebranie i weryfikacja pieśni religijnych, modlitw i akordów gitarowych

> **Aktualizacja 2026-11-07:** wymóg kompletnej proweniencji i recenzji jako
> warunku publikacji z poziomu formularza modlitw został zniesiony — formularz
> edycji modlitwy nie pokazuje przełącznika „Status” ani komunikatu o blokadzie
> („Publikacja wymaga kompletnej proweniencji i recenzji. (…)”). Reguły API,
> migracje oraz walidator i import treści (`content:validate`, `content:import`)
> pozostają bez zmian, dopóki osobna decyzja ich nie zmieni.

- **Typ:** zadanie zbiorcze (dane + prawo + import + jedna poprawka UI)
- **Priorytet:** P0/P1 — część prawna blokuje publikację
- **Warstwa:** backend, frontend, dokumentacja
- **Zależy od:** —
- **Blokuje:** publikację rzeczywistych treści w śpiewniku i modlitwach
- **Rozmiar:** L
- **Wymaga ADR:** tak — model proweniencji treści przed kodem
- **Etykiety:** `warstwa:backend`, `warstwa:frontend`, `warstwa:dokumentacja`, `wymaga-ADR`, `bezpieczenstwo`, `faza:2-aplikacja-pielgrzyma`, `rozmiar:L`

## 1. Cel

Zebrać do aplikacji **prawdziwe, sprawdzone treści**: pieśni religijne, modlitwy
i akordy gitarowe. Każda treść ma źródło, status prawny, autora i weryfikację.
Jednocześnie naprawiamy błąd, przez który diagramy chwytów w ogóle się nie renderują.

To zadanie jest **jednym issue zbiorczym** — zawiera wszystkie kroki potrzebne do
bezpiecznej publikacji treści. Realizuj je etapami, commitując po każdym etapie.

## 2. Definicja „poprawne w 100%”

Dane uznajemy za poprawne tylko wtedy, gdy spełnione są **wszystkie** warunki:

1. **Zgodność ze źródłem** — tekst przepisany znak w znak, z interpunkcją i pisownią.
   Różnice między wydaniami są odnotowane, nie „wygładzone” po cichu.
2. **Prawa potwierdzone** — wpis w rejestrze: domena publiczna (z datami śmierci
   autorów), licencja (np. CC BY-SA 4.0) albo pisemna zgoda właściciela praw.
   Brak podstawy prawnej = treść nie jest publikowana.
3. **Akordy potwierdzone muzycznie** — każdy akord i przejście sprawdza człowiek
   grający na gitarze, na podstawie melodii lub nagrania referencyjnego.
4. **Proweniencja** — URL, nazwa wydania, data dostępu, numer strony lub sekcji.
5. **Recenzja dwóch osób** — autor wpisu i recenzent.
6. **Test automatyczny** — import odrzuca rekord bez źródła, licencji i weryfikacji.
7. **Zakaz treści wygenerowanych przez AI bez weryfikacji** — AI może porządkować,
   ale nie jest źródłem tekstu ani akordów.

**Zasada nadrzędna:** lepiej opublikować mniej pieśni, ale każdą z pełną
proweniencją, niż 200 pieśni o nieustalonym statusie prawnym.

## 3. Kontekst w aplikacji

- Aplikacja pielgrzyma ma już widoki: plan, modlitwy, śpiewnik, mapa, konto
  (`apps/web/src/views/`). Śpiewnik i modlitwy czytają dane z API przez
  `contentRepo` (`apps/web/src/stores/library.ts:42-50`).
- Model `songs`: `title`, `author`, `category`, `tags`, `lines` (`SongLine[]` =
  `{ text, chords }`), `sort_order`, `is_published`
  (`packages/shared/src/types.ts`, `docs/architecture/model-danych.md` rozdz. 3.5).
- Model `prayers`: `title`, `category`, `subtitle`, `body` (editor), `sort_order`,
  `is_published` (`docs/architecture/model-danych.md` rozdz. 3.6).
- **Brak pól proweniencji** — nie ma źródła, licencji, daty weryfikacji ani autora
  weryfikacji. `is_published` jest jedyną bramką publikacji.
- Seed jest demonstracyjny: 5 pieśni i 5 modlitw z prototypu, w większości bez autora
  (`apps/api/seed/seed.mjs:149-180`, `legacy/pielgrzym-vue/src/data/songs.json`).
- Słownik chwytów: `apps/web/src/assets/chords.json` — 10 wpisów (`D`, `G`, `A`, `C`,
  `e`, `E`, `a`, `d`, `h`, `F`) w formacie `svguitar` (`fingers`, `barres`).
- Renderowanie: `packages/ui/src/components/ChordDiagram.vue` używa `svguitar`
  **2.10.1** (MIT).
- **Błąd:** `apps/web/src/views/SongView.vue:89` przekazuje `:shape`, a komponent
  oczekuje `fingers` i `barres` — diagramy się nie renderują, zostają chipy.

## 4. Ustalenia prawne (stan 2026-10-25)

### 4.1 Potwierdzone

| # | Ustalenie | Źródło |
| --- | --- | --- |
| 1 | Ochrona trwa co do zasady życie autora + **70 lat po śmierci**; terminy dla tekstu, melodii, tłumaczenia i opracowania liczy się **osobno**. | [Ustawa — Lex](https://sip.lex.pl/akty-prawne/dzu-dziennik-ustaw/prawo-autorskie-i-prawa-pokrewne-16795787) |
| 2 | **Art. 31** pozwala nieodpłatnie wykonywać publicznie rozpowszechnione utwory podczas ceremonii religijnych, jeżeli nie łączy się to z korzyścią majątkową, wykonawcy nie są wynagradzani, a wydarzenie nie ma charakteru reklamowego ani wyborczego. | [Ustawa — Lex](https://sip.lex.pl/akty-prawne/dzu-dziennik-ustaw/prawo-autorskie-i-prawa-pokrewne-16795787), [analiza TPN](https://czasopisma.marszalek.com.pl/images/pliki/tpn/5/TPN2013209.pdf) |
| 3 | Art. 31 **nie obejmuje** drukowania, publikowania w aplikacji ani redystrybucji tekstów i akordów. To odrębne pola eksploatacji. | [Analiza TPN](https://czasopisma.marszalek.com.pl/images/pliki/tpn/5/TPN2013209.pdf) |
| 4 | KEP ujednoliciła teksty modlitw uchwałami **26/386/2020** i **28/386/2020** z 28.08.2020; tekst integralny jest opublikowany. Zgodnie z załącznikiem do uchwały **łamanie tekstu i układ linii nie należą do elementów istotnych**. | [Tekst integralny KEP](https://www.zyciezakonne.pl/dokumenty/polskie-dokumenty-o-zyciu-konsekrowanym/episkopat-polski/episkopat-polski-konferencja-episkopatu-polski/2020-08-28-warszawa-komisja-ds-kultu-bozego-i-dyscypliny-sakramentow-kep-modlitwy-w-jezyku-polskim-ujednolicone-przez-konferencje-episkopatu-polski-tekst-integralny-145118/) |
| 5 | Serwisy z modlitwami (diecezjalne, parafialne, `liturgia.wiara.pl`) publikują teksty KEP, ale **nie deklarują licencji** na dalsze wykorzystanie w aplikacji. | [Przykład reprodukcji](https://parafia-glucholazy.pl/kk2zgw), [PDF](https://liturgia.wiara.pl/files/20/09/25/064005_XV5X_Modlitewnik_polski.pdf) |
| 6 | **Biblica „Słowo Życia”** (OPLNT, 2016) jest udostępniona na **CC BY-SA 4.0**; wymaga oznaczenia autorstwa i zachowania share-alike. | [eBible — polsz](https://ebible.org/details.php?id=polsz) |
| 7 | **„Święta Biblia”** (Uwspółcześniona Biblia Gdańska, 2018, Fundacja Wrota Nadziei) jest udostępniona na **CC BY-ND 4.0**; wolno rozpowszechniać z oznaczeniem, ale **bez zmiany słów i interpunkcji**. | [eBible — polubg](https://ebible.org/bible/details.php?id=polubg) |
| 8 | Hymnary.org jest **indeksem**, a nie wolną bazą: prawa do poszczególnych utworów zależą od utworu; współczesne pieśni często są pod CCLI lub OneLicense. | [Hymnary FAQ](https://hymnary.org/faq) |
| 9 | **OpenChristianData** udostępnia kurację i metadane na **CC0-1.0**; zbiór `hymnary-pd` dotyczy hymnów w domenie publicznej. CC0 nie obejmuje automatycznie tekstów spoza tego zbioru. | [README hymnary-pd](https://github.com/OpenChristianData/open-christian-data/blob/main/data/hymns/hymnary-pd/README.md) |
| 10 | **ChordPro** to otwarty, tekstowy format zapisu tekstu z akordami; referencyjna implementacja jest na **Artistic License 2.0**. Licencja programu nie dotyczy praw do tekstów piosenek. | [chordpro.org](https://www.chordpro.org/), [GitHub](https://github.com/chordpro/chordpro) |
| 11 | **svguitar** jest na licencji **MIT**; w repo jest wersja **2.10.1**. | [GitHub](https://github.com/omnibrain/svguitar), `node_modules/svguitar/package.json` |
| 12 | **String Warrior** udostępnia trzy powierzchnie danych na **CC BY 4.0**; nie jest potwierdzone, że obejmuje to polskie pieśni kościelne. | [Licencja](https://stringwarrior.com/license) |
| 13 | **Chordonomicon** (arXiv 2410.22046) to zbiór ok. 666 tys. utworów i progresji na **CC BY 4.0**; licencja zbioru nie usuwa praw do tekstów ani nagrań. | [arXiv](https://arxiv.org/html/2410.22046v3) |

### 4.2 Brak potwierdzenia — wymaga kontaktu z właścicielem

| Obszar | Czego nie wiemy |
| --- | --- |
| Teksty KEP | Czy istnieje zgoda na publikację tekstów modlitw w aplikacji; trzeba zapytać Komisję ds. Kultu Bożego i Dyscypliny Sakramentów KEP. |
| Biblia Tysiąclecia | Warunki cytowania i publikacji fragmentów; wydawca: Pallottinum. |
| Śpiewnik Giszowca | Licencja na teksty, nuty i akordy; strona nie deklaruje licencji. |
| `spiewnik.wywrota.pl` | Licencja na 912 opracowań; brak deklaracji. |
| `rafalpiwowarczuk.pl` | Licencja na „darmowe” nuty i akordy; brak deklaracji. |
| `chords.pl` | Licencja na chwyty; brak deklaracji. |
| Śpiewnik Siedleckiego | Prawa do konkretnego wydania i opracowań redakcyjnych. |
| OpenSong | Pełna specyfikacja formatu i licencja przykładowej bazy. |

## 5. Mapa źródeł — co z czego bierzemy

| Źródło | URL | Przydatne do | Status |
| --- | --- | --- | --- |
| KEP — modlitwy ujednolicone | https://www.zyciezakonne.pl/dokumenty/polskie-dokumenty-o-zyciu-konsekrowanym/episkopat-polski/episkopat-polski-konferencja-episkopatu-polski/2020-08-28-warszawa-komisja-ds-kultu-bozego-i-dyscypliny-sakramentow-kep-modlitwy-w-jezyku-polskim-ujednolicone-przez-konferencje-episkopatu-polski-tekst-integralny-145118/ | modlitwy | tekst oficjalny; licencja do ustalenia |
| PDF modlitw KEP | https://liturgia.wiara.pl/files/20/09/25/064005_XV5X_Modlitewnik_polski.pdf | modlitwy | reprodukcja; nie jest licencją |
| Watykan — modlitwy PL | https://www.vatican.va/content/francesco/pl/prayers.html | modlitwy papieskie | tekst oficjalny; prawa do tłumaczenia do ustalenia |
| eBible — Słowo Życia | https://ebible.org/details.php?id=polsz | cytaty biblijne | CC BY-SA 4.0 |
| eBible — Święta Biblia | https://ebible.org/bible/details.php?id=polubg | cytaty biblijne | CC BY-ND 4.0 |
| Hymnary.org | https://hymnary.org/ | metadane hymnów | per utwór; CCLI/OneLicense |
| OpenChristianData | https://github.com/OpenChristianData/open-christian-data | hymny PD, metadane | CC0-1.0 dla kuracji |
| SongSelect CCLI | https://songselect.ccli.com/search/results?list=publicdomain | filtr PD | subskrypcja; per utwór |
| ChordPro | https://www.chordpro.org/ | format importu | format otwarty |
| OpenSong | https://opensong.org/ | format alternatywny | specyfikacja niepotwierdzona |
| svguitar | https://github.com/omnibrain/svguitar | diagramy chwytów | MIT |
| tonal | https://github.com/tonaljs/tonal | teoria muzyki, transpozycja | do weryfikacji w npm |
| Śpiewnik Giszowiec | https://www.giszowiec.org/spiewnik | teksty, nuty, akordy | licencja niepotwierdzona |
| Wywrota — piosenki religijne | https://spiewnik.wywrota.pl/piosenki-religijne | akordy, teksty | licencja niepotwierdzona |
| Rafał Piwowarczuk — nuty | https://rafalpiwowarczuk.pl/nuty-religijne | nuty, teksty, akordy | licencja niepotwierdzona |
| Śpiewnik Siedleckiego | https://spiewniksiedleckiego.pl/ | pieśni tradycyjne | prawa wydania do ustalenia |
| Chords.pl | https://www.chords.pl/chwyty/religijne | chwyty | licencja niepotwierdzona |
| BN — zbiory cyfrowe | https://www.bn.org.pl/uslugi/centrum-kompetencji/udostepnianie-zbiorow-cyfrowych/ | skany, domena publiczna | regulamin BN |
| WBC Poznań — śpiewnik | https://www.wbc.poznan.pl/dlibra/publication/325416/edition/298166 | pieśni XIX w. | domena publiczna (konkretne wydanie) |
| Radom — Mioduszewski | https://bc.radom.pl/dlibra/doccontent?id=23148 | pieśni XIX w. | domena publiczna (konkretne wydanie) |
| DBC Wrocław — śpiewnik | https://dbc.wroc.pl/dlibra/publication/153845/edition/112840 | pieśni XIX/XX w. | „Domena publiczna” dla konkretnej pozycji |
| Ustawa — Lex | https://sip.lex.pl/akty-prawne/dzu-dziennik-ustaw/prawo-autorskie-i-prawa-pokrewne-16795787 | prawo | tekst aktu |
| Analiza art. 31 | https://czasopisma.marszalek.com.pl/images/pliki/tpn/5/TPN2013209.pdf | prawo | artykuł naukowy |
| Sztuka sakralna a prawo autorskie | https://czasopisma.kul.pl/index.php/spw/article/download/12899/12064/47153 | prawo | artykuł naukowy |

## 6. Zadania

### 6.1. Rejestr źródeł i licencji + ADR modelu proweniencji (P0)

**Cel:** jedno źródło prawdy o autorstwie, źródle, licencji i weryfikacji każdej treści.

- [ ] **ADR (nowy numer)**: model proweniencji treści. Rozstrzygnąć:
  - czy dodać pola do `songs` i `prayers`, czy osobną kolekcję `content_sources`;
  - minimalny zestaw pól: `source_name`, `source_url`, `source_accessed_at`,
    `license_status`, `license_code`, `license_url`, `attribution`,
    `verified_at`, `verified_by`, `verification_note`;
  - wartości `license_status`: `public_domain`, `cc_by`, `cc_by_sa`, `cc_by_nd`,
    `permission`, `licensed`, `unknown`, `forbidden`;
  - czy `sources` ma być tablicą JSON (wiele wydań jednego utworu), czy relacją;
  - regułę publikacji: tylko `public_domain`, `cc_*`, `permission`, `licensed`
    **i** niepuste `verified_at` / `verified_by`;
  - sposób migracji istniejących 5 pieśni i 5 modlitw (wpis `unknown`, bez publikacji).
- [ ] **Rejestr** w formacie z ADR (CSV albo JSON w repo). Kolumny: `item_type`,
  `slug`, `title`, `author_text`, `author_music`, `translator`, `arrangement`,
  `death_dates`, `source_name`, `source_url`, `source_page`, `accessed_at`,
  `license_status`, `license_code`, `license_url`, `attribution`, `verified_at`,
  `verified_by`, `notes`.
- [ ] **Walidator** (skrypt Node, bez nowej zależności): blokuje rekord bez wymaganych
  pól.
- [ ] **Bramka w CI**: `npm run content:validate` kończy się błędem, jeśli istnieje
  opublikowany rekord bez proweniencji.
- [ ] **Procedura korekty**: kto może zmienić wpis, jak oznaczyć wersję, jak wycofać
  treść z publikacji.
- [ ] **Rejestr początkowy**: 5 pieśni i 5 modlitw z seeda dostaje wpisy
  `license_status = unknown` i `is_published = false` do czasu weryfikacji.

**Kryteria akceptacji:**
- [ ] ADR istnieje i jest zatwierdzony **przed** pierwszą migracją lub zmianą modelu.
- [ ] Rejestr zawiera wszystkie pola; nie ma rekordów bez `source_url`
      i `license_status`.
- [ ] Walidator przechodzi na poprawnym rejestrze i **failuje** na rekordzie
      z brakującym źródłem lub statusem `unknown` przy `is_published = true`.
- [ ] Test negatywny: publikacja pieśni z `license_status = unknown` jest odrzucona.
- [ ] Test negatywny: `public_domain` bez dat śmierci autorów tekstu i melodii
      jest odrzucone.
- [ ] Wszystkie rekordy seeda mają wpis `unknown` i są nieopublikowane.

### 6.2. Pieśni — teksty i prawa (P1)

**Cel:** 30 pieśni z pełnym tekstem, autorami, źródłem, statusem prawnym
i weryfikacją dwóch osób.

- [ ] Wybrać **30 pieśni** na pierwsze wydanie: na pielgrzymkę, do mszy, maryjne,
      uwielbieniowe, patriotyczne.
- [ ] Dla każdej pieśni ustalić **osobno**: autora tekstu i rok śmierci, autora
      melodii i rok śmierci, tłumacza i rok śmierci, autora opracowania/harmonizacji,
      wydawcę konkretnego wydania.
- [ ] Ustalić status: `public_domain` tylko wtedy, gdy **wszystkie** chronione
      elementy (tekst, melodia, tłumaczenie, opracowanie) są w domenie publicznej
      albo mamy zgodę na elementy chronione.
- [ ] Przepisać tekst znak w znak; zapisać `source_url`, `source_page`, `accessed_at`.
- [ ] Porównać z **drugim, niezależnym źródłem**; różnice zapisać w `notes`.
- [ ] Zachować pisownię i interpunkcję źródła; ujednolicić tylko oczywiste błędy OCR
      — z adnotacją.
- [ ] Dodać `slug` kebab-case, unikalny w obrębie pielgrzymki; `category` i `tags`
      zgodnie z modelem.
- [ ] Dla każdej pieśni dodać co najmniej 4 linie (jeśli utwór jest dłuższy);
      zakaz skracania tekstu.
- [ ] Rekordy bez pełnej proweniencji pozostają `is_published = false`.

**Status wyjściowy pieśni z seeda:**

| Slug | Tytuł | Autor w seedzie | Status prawny |
| --- | --- | --- | --- |
| `barka` | Barka | ks. Stanisław Szmidt | **do weryfikacji** — potwierdzić autora tekstu i melodii, daty śmierci, wydanie |
| `czarna-madonna` | Czarna Madonna | brak | **do weryfikacji** — autor tekstu i melodii nieustalony |
| `boze-cos-polske` | Boże, coś Polskę | brak | **do weryfikacji** — przypisać autorstwo tekstu i melodii, potwierdzić daty |
| `jezus-sila` | Jezus siłą mą | brak | **do weryfikacji** — autor nieustalony |
| `abba-ojcze` | Abba Ojcze | brak | **do weryfikacji** — autor nieustalony |

Powyższe wpisy **nie są** deklaracją domeny publicznej.

**Kryteria akceptacji:**
- [ ] 30 pieśni ma komplet danych w rejestrze.
- [ ] Każda pieśń ma `source_url`, `source_page`, `accessed_at`, `license_status`
      inny niż `unknown`.
- [ ] Każda pieśń ma drugie źródło tekstu albo jedno źródło oficjalne i recenzenta.
- [ ] Zero pieśni opublikowanych z `license_status = unknown`.
- [ ] Zero tekstów przepisanych wyłącznie z serwisu bez licencji.
- [ ] Test negatywny: pieśń z nieustalonym autorem tekstu lub melodii nie przechodzi
      walidatora publikacji.
- [ ] Test negatywny: tekst różniący się od źródła w nieodnotowanych miejscach
      jest odrzucany przez recenzenta.

### 6.3. Akordy gitarowe — opracowania, weryfikacja i słownik chwytów (P1)

**Cel:** każda pieśń ma poprawne akordy, a każdy symbol ma diagram chwytu.

- [ ] **Konwencja nazewnictwa**: zapisać w dokumentacji:
  - struny: 1 = najcieńsza (e), 6 = najgrubsza (E);
  - `fingers`: `[struna, próg]`, `'x'` dla struny martwej;
  - `barres`: `{ fromString, toString, fret }`;
  - nazwy akordów: `H`/`h`/`B`/`b`, krzyżyki `F#`, bemole `Bb`, septymy `G7`;
  - **zakaz** mieszania notacji w jednej pieśni.
- [ ] **Własne opracowania**: dla każdej pieśni z 6.2 przygotować akordy na gitarę
      (bez kapodastra albo z jawnie zapisanym kapodastrem), zgodne z melodią.
- [ ] **Weryfikacja muzyczna**: każdą pieśń sprawdza człowiek grający na gitarze;
      zapis: `verified_by`, `verified_at`, `verification_note`.
- [ ] **Uzupełnić słownik** o wszystkie symbole używane w 30 pieśniach. Minimum:
      akordy durowe i molowe w zakresie C–B, krzyżyki i bemole, septymy, `sus`,
      `add9`, `m7`, `maj7` — zakres wynika z repertuaru.
- [ ] **Test kompletności**: dla każdej pieśni każdy symbol z `lines[].chords` musi
      mieć wpis w słowniku; brak wpisu = błąd walidacji.
- [ ] **Fallback**: nieznany chwyt nadal pokazuje etykietę tekstową, ale walidacja
      publikacji go nie przepuszcza.
- [ ] **Kapodaster**: jeśli pieśń wymaga capo, zapisać to w danych.
- [ ] **Testy**: normalizacja nazw, kompletność słownika, renderowanie diagramu;
      test negatywny dla nieznanego chwytu.
- [ ] **Zakaz kopiowania diagramów** z serwisów chwytów; diagramy generujemy
      z własnych danych przez `svguitar`.

**Kryteria akceptacji:**
- [ ] Wszystkie 30 pieśni mają akordy sprawdzone przez muzyka.
- [ ] Każdy symbol akordu z pieśni ma wpis w `chords.json`.
- [ ] Test negatywny: pieśń z akordem `C#m7` bez wpisu w słowniku nie przechodzi
      walidacji publikacji.
- [ ] Test negatywny: pieśń z mieszaną notacją (`H` i `B`) jest odrzucona.
- [ ] Diagramy renderują się w widoku pieśni (po naprawie 6.7).

### 6.4. Modlitwy — oficjalne teksty, zgody, wersjonowanie (P1)

**Cel:** 20 modlitw z oficjalnego tekstu KEP/Watykan, z potwierdzoną podstawą
publikacji i wersjonowaniem.

- [ ] Wybrać **20 modlitw** z oficjalnego wykazu KEP oraz modlitwy papieskie.
- [ ] Dla każdej zapisać: źródło, URL, data dostępu, numer uchwały lub dokumentu,
      status publikacji (`permission`, `licensed`, `public_domain`, `unknown`),
      treść dokładnie z oficjalnego tekstu.
- [ ] Wystąpić o **pisemną zgodę** na publikację tekstów KEP; do czasu uzyskania
      zgody rekordy pozostają `is_published = false`.
- [ ] Dla cytatów biblijnych wybrać przekład: `CC BY-SA 4.0` (Słowo Życia),
      `CC BY-ND 4.0` (Święta Biblia) albo uzyskać zgodę wydawcy Biblii Tysiąclecia.
      Wybór zapisać w rejestrze; nie mieszać przekładów bez adnotacji.
- [ ] Zachować łamanie linii według potrzeb UI — KEP dopuszcza inne łamanie;
      **nie zmieniać słów ani interpunkcji**.
- [ ] Dodać `source_ref` i `version` (np. `KEP 26/386/2020`).
- [ ] Renderować `body` jako tekst; zakaz `v-html` i zakaz HTML w treści.
- [ ] Dodać stopkę „Źródło: KEP, uchwała nr …” w widoku modlitwy.
- [ ] Testy: porównanie treści z oficjalnym tekstem, test negatywny dla HTML
      w `body`, test negatywny dla modlitwy bez zgody.

**Kryteria akceptacji:**
- [ ] 20 modlitw ma tekst zgodny z oficjalnym źródłem (znak w znak, z wyjątkiem
      dozwolonego łamania linii).
- [ ] Każda modlitwa ma `source_ref`, `version`, `license_status` i `verified_by`.
- [ ] Żadna modlitwa nie jest opublikowana bez potwierdzonej podstawy prawnej.
- [ ] Cytaty biblijne mają wskazany przekład i attribution.
- [ ] Test negatywny: `license_status = unknown` nie przechodzi walidacji.
- [ ] Test negatywny: `body` z `<script>` lub innym HTML jest odrzucane.

### 6.5. Import i walidacja danych (P1)

**Cel:** jedno polecenie importuje zatwierdzone treści, waliduje schemat
i proweniencję, nie wykonuje częściowych zapisów, jest idempotentne i zostawia raport.

- [ ] Dodać schemat zod dla rekordu importu (pola obowiązkowe: `slug`, `title`,
      `lines`/`body`, `sources`, `verified_at`, `verified_by`).
- [ ] Walidacja: `slug` unikalny w pielgrzymce; `lines` niepuste; `chords` tylko
      z dozwolonej notacji; `body` bez HTML; `sources` niepuste i bez `unknown`
      dla publikacji; `public_domain` wymaga dat śmierci; `cc_*` wymaga attribution
      i `license_url`.
- [ ] Polecenie `npm run content:import -- --file <plik> --dry-run` (dry-run
      domyślnie; zapis tylko z `--write`).
- [ ] Raport: przyjęte, odrzucone, zaktualizowane; powód odrzucenia per rekord;
      kod wyjścia 1, jeśli cokolwiek odrzucono w `--write`.
- [ ] Idempotencja: klucz naturalny `(pilgrimage, slug)`; drugi import nie tworzy
      duplikatów.
- [ ] Transakcyjność: najpierw walidacja całego pliku, potem zapis; przy błędzie
      nic nie jest zapisane.
- [ ] Nie importować `chords.json` do bazy.
- [ ] Testy: poprawny plik; brak `sources`; `unknown` + publikacja; duplikat `slug`;
      HTML w `body`; nieznany akord; błąd w jednym rekordzie = zero zapisów.

**Kryteria akceptacji:**
- [ ] `npm run content:import -- --file fixtures/valid.json --dry-run` przechodzi
      i wypisuje raport.
- [ ] `npm run content:import -- --file fixtures/invalid.json --write` kończy się
      kodem 1 i **nie zapisuje niczego**.
- [ ] Import jest idempotentny (dwa uruchomienia = ta sama liczba rekordów).
- [ ] Raport zawiera powód odrzucenia dla każdego rekordu.
- [ ] Żadna nowa zależność nie została dodana bez decyzji z ADR.

**Format wejściowy:** JSON zgodny z `songSchema` / `prayerSchema`
(`packages/shared/src/schemas/records.ts`) plus pola rejestru. ChordPro może być
formatem pomocniczym; OpenSong nie jest przyjmowany do potwierdzenia specyfikacji
i licencji.

### 6.6. Przegląd prawny i zgody (P0, blokada publikacji)

**Cel:** udokumentowana decyzja prawna dla każdego źródła i typu treści; brak wpisu
= brak publikacji.

- [ ] Sporządzić **checklistę prawną** dla: pieśni, modlitwy, cytatu biblijnego,
      diagramu chwytu, nut.
- [ ] Dla każdego źródła z sekcji 5 ustalić: właściciela praw, podstawę publikacji
      (PD, licencja, zgoda, umowa), wymagane oznaczenie autorstwa, czy wolno
      modyfikować (ND vs SA), czy wolno używać komercyjnie.
- [ ] Wystąpić o zgody: KEP — Komisja ds. Kultu Bożego i Dyscypliny Sakramentów
      (teksty modlitw); wydawca Biblii Tysiąclecia (jeśli będziemy cytować);
      wydawcy śpiewników, z których chcemy korzystać.
- [ ] Zarejestrować odpowiedzi (data, osoba, zakres zgody, warunki).
- [ ] Przygotować **listę treści zatwierdzonych** i **listę zablokowanych**
      z powodem.
- [ ] Zdefiniować bramkę wydania: `npm run content:validate` + podpisana checklista.
- [ ] Przeszkolić redaktora: co wolno wpisać, czego nie wolno kopiować.
- [ ] Nie usuwać informacji o autorstwie i licencji z UI.

**Kryteria akceptacji:**
- [ ] Checklista prawna jest wypełniona i podpisana przez człowieka.
- [ ] Każde źródło ma status: `approved`, `rejected` albo `pending`.
- [ ] Żadna treść `pending` nie jest opublikowana.
- [ ] Zgody są załączone jako pliki lub linki (bez danych osobowych w repo).
- [ ] Lista treści zatwierdzonych jest zgodna z rejestrem.
- [ ] Test negatywny procesu: nowa treść bez wpisu w checkliście nie przechodzi
      publish gate.
- [ ] Decyzja o art. 31 jest zapisana wprost: dotyczy wykonania, nie publikacji
      w aplikacji.

### 6.7. Naprawa `ChordDiagram` w `SongView` (P0)

**Objaw:** w widoku pieśni zamiast diagramów chwytów pokazują się tylko chipy.

**Dowód:**
- `apps/web/src/views/SongView.vue:89` przekazuje `:shape="dictionary[chord]"`.
- `packages/ui/src/components/ChordDiagram.vue:16-20` deklaruje `chord`, `fingers`,
  `barres` — **nie ma propa `shape`**.
- `packages/ui/src/components/ChordDiagram.vue:64` renderuje `QChip`, gdy `fingers`
  jest puste.
- Test `packages/ui/src/components/ChordDiagram.test.ts` montuje komponent
  z `fingers` i `barres`, więc przechodzi — błąd jest w widoku.

**Poprawka:**

```vue
<ChordDiagram
  v-for="chord in uniqueChords"
  :key="chord"
  :chord="chord"
  :fingers="dictionary[chord]?.fingers"
  :barres="dictionary[chord]?.barres"
/>
```

- [ ] Poprawić `SongView.vue`.
- [ ] Dodać test widoku, który **failuje przed poprawką**: montuje `SongView`
      z pieśnią zawierającą akord `D` i sprawdza, że w DOM jest `svg`.
- [ ] Sprawdzić, że nieznany akord nadal pokazuje chip (fallback).
- [ ] Sprawdzić, że `ChordDiagram` nie dostaje atrybutu `shape`.

**Kryteria akceptacji:**
- [ ] Widok pieśni renderuje diagramy dla wszystkich akordów z `chords.json`.
- [ ] Test widoku przechodzi i przed poprawką failował (wklejony wynik).
- [ ] Test nieznanego akordu przechodzi.

## 7. Kolejność wykonania

```text
1. Rejestr + ADR (6.1)
2. Przegląd prawny: zgody i decyzje (6.6) — równolegle z 6.1
3. Pieśni (6.2) i modlitwy (6.4) — po ADR
4. Akordy (6.3) — równolegle z 6.2
5. Import i walidacja (6.5) — po ADR
6. Bug ChordDiagram (6.7) — niezależnie, może iść pierwszy
```

## 8. Bramka jakości i dowód wykonania

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run content:validate
```

Wszystkie polecenia muszą przejść. Do issue wklejamy **polecenia i fragmenty
prawdziwego wyjścia**, nie parafrazę.

Dodatkowo:
- [ ] Rejestr z kompletem wpisów (link do pliku).
- [ ] Dla 3 pieśni: zrzut źródła, diff i wpis recenzenta.
- [ ] Dla 3 modlitw: diff z oficjalnym tekstem i dokument zgody.
- [ ] Tabela „pieśń → akordy → źródło/opracowanie → weryfikujący”.
- [ ] Wynik testu `SongView` przed poprawką (fail) i po (pass).
- [ ] `git diff --stat`.

## 9. Czego NIE robimy

- Nie zakładamy, że „tradycyjna” albo „ludowa” oznacza domenę publiczną.
- Nie kopiujemy tekstów, akordów ani diagramów z Giszowca, Wywroty, Chords.pl,
  Ultimate Guitar, Rafała Piwowarczuka bez pisemnej zgody.
- Nie traktujemy art. 31 jako licencji na aplikację.
- Nie publikujemy tekstów KEP bez zgody, nawet jeśli są dostępne w internecie.
- Nie parafrazujemy modlitw i nie „uwspółcześniamy” języka.
- Nie dodajemy kolekcji `chords` do bazy.
- Nie dodajemy transpozycji interaktywnej ani nowych funkcji śpiewnika w tym issue.
- Nie zgadujemy akordów z tekstu — akordy wynikają z melodii.
- Nie publikujemy rekordu „na próbę”, żeby zobaczyć, jak wygląda.

## 10. Ryzyka

- Brak zgody KEP może zablokować większość modlitw — wtedy publikujemy tylko treści
  z potwierdzoną podstawą i mówimy o tym wprost.
- Część pieśni może mieć nieustalonych autorów — wtedy nie publikujemy, nawet jeśli
  „wszyscy je znają”.
- Różnice między wydaniami mogą być duże; wybór wariantu to decyzja redakcyjna.
- Przekłady biblijne mają różne warunki (SA vs ND); pomyłka może naruszyć licencję.
- Import może nadpisać ręcznie poprawione treści — dlatego klucz naturalny
  i raport zmian.
- Rozbudowa modelu może wymagać migracji i cofnięcia — ADR musi opisać rollback.
- `verified_by` to identyfikator organizatora, nie e-mail w plaintext.
