# Nowe issues — treści śpiewnika, modlitw i akordów

> **Status:** issue utworzone na GitHubie: [#156](https://github.com/pasjonatprogramowania/ordynariat-app/issues/156).
> Ten katalog przechowuje treść źródłową issue do przeglądu i edycji.
> Zgodnie z [AGENTS.md](../../../AGENTS.md) § 3 każda kolejna operacja na GitHubie
> wymaga wyraźnej zgody człowieka.
>
> Data researchu: **2026-10-25**. Źródła: Perplexity (Sonar Pro) + weryfikacja
> wskazanych stron przez `fetch`. Każde twierdzenie ma przypisany URL albo jest
> oznaczone jako **brak potwierdzenia**.

## 1. Po co ten katalog

Aplikacja ma już działający śpiewnik, modlitwy i diagramy chwytów, ale dane są
demonstracyjne (5 pieśni, 5 modlitw z prototypu). Celem tych issues jest zebranie
**prawdziwych, sprawdzonych treści** i zabezpieczenie ich **proweniencji oraz praw**,
zanim cokolwiek trafi do publikacji.

Ten katalog **nie jest** czwartą warstwą backlogu i nie zmienia numeracji
`Z-01..Z-20`. Po zatwierdzeniu issues trafiają na GitHub, a zadania implementacyjne
do odpowiedniego epiku w `docs/backlog/epiki/`.

## 2. Definicja „poprawne w 100%”

Dane uznajemy za poprawne tylko wtedy, gdy spełnione są **wszystkie** warunki:

1. **Zgodność ze źródłem** — tekst jest przepisany znak w znak z podanego źródła,
   z zachowaniem interpunkcji i pisowni. Różnice między wydaniami są odnotowane,
   nie „wygładzone” po cichu.
2. **Prawa potwierdzone** — istnieje wpis w rejestrze: domena publiczna (z datami
   śmierci autorów), licencja (np. CC BY-SA 4.0) albo pisemna zgoda właściciela praw.
   Brak podstawy prawnej = treść nie jest publikowana.
3. **Akordy potwierdzone muzycznie** — każdy akord i każde przejście sprawdza
   człowiek grający na gitarze, na podstawie melodii lub nagrania referencyjnego.
4. **Proweniencja** — URL, nazwa wydania, data dostępu, numer strony lub sekcji.
5. **Recenzja dwóch osób** — autor wpisu i recenzent; konflikt interesów wykluczony.
6. **Test automatyczny** — import odrzuca rekord bez źródła, licencji i weryfikacji.
7. **Zakaz treści wygenerowanych przez AI bez weryfikacji** — AI może pomóc
   w porządkowaniu, ale nie jest źródłem tekstu ani akordów.

**Zasada nadrzędna:** lepiej opublikować mniej pieśni, ale każdą z pełną
proweniencją, niż 200 pieśni o nieustalonym statusie prawnym.

## 3. Ustalenia z researchu (2026-10-25)

### 3.1 Potwierdzone

| # | Ustalenie | Źródło |
| --- | --- | --- |
| 1 | Polska ustawa o prawie autorskim chroni utwór co do zasady przez życie autora i **70 lat po jego śmierci**; terminy dla tekstu, melodii, tłumaczenia i opracowania liczy się **osobno**. | [Ustawa — Lex](https://sip.lex.pl/akty-prawne/dzu-dziennik-ustaw/prawo-autorskie-i-prawa-pokrewne-16795787) |
| 2 | **Art. 31** pozwala nieodpłatnie wykonywać publicznie rozpowszechnione utwory podczas ceremonii religijnych, jeżeli nie łączy się to z korzyścią majątkową, wykonawcy nie są wynagradzani, a wydarzenie nie ma charakteru reklamowego ani wyborczego. | [Ustawa — Lex](https://sip.lex.pl/akty-prawne/dzu-dziennik-ustaw/prawo-autorskie-i-prawa-pokrewne-16795787), [analiza TPN](https://czasopisma.marszalek.com.pl/images/pliki/tpn/5/TPN2013209.pdf) |
| 3 | Art. 31 **nie obejmuje** drukowania, publikowania w aplikacji ani redystrybucji tekstów i akordów. To odrębne pola eksploatacji. | [Analiza TPN](https://czasopisma.marszalek.com.pl/images/pliki/tpn/5/TPN2013209.pdf) |
| 4 | KEP ujednoliciła teksty modlitw uchwałami **26/386/2020** i **28/386/2020** z 28.08.2020; tekst integralny jest opublikowany. Zgodnie z załącznikiem do uchwały **łamanie tekstu i układ linii nie należą do elementów istotnych**. | [Tekst integralny KEP](https://www.zyciezakonne.pl/dokumenty/polskie-dokumenty-o-zyciu-konsekrowanym/episkopat-polski/episkopat-polski-konferencja-episkopatu-polski/2020-08-28-warszawa-komisja-ds-kultu-bozego-i-dyscypliny-sakramentow-kep-modlitwy-w-jezyku-polskim-ujednolicone-przez-konferencje-episkopatu-polski-tekst-integralny-145118/) |
| 5 | Serwisy z modlitwami (diecezjalne, parafialne, `liturgia.wiara.pl`) publikują teksty KEP, ale **nie deklarują licencji** na dalsze wykorzystanie w aplikacji. | [Przykład reprodukcji](https://parafia-glucholazy.pl/kk2zgw), [PDF](https://liturgia.wiara.pl/files/20/09/25/064005_XV5X_Modlitewnik_polski.pdf) |
| 6 | **Biblica „Słowo Życia”** (OPLNT, 2016) jest udostępniona na **CC BY-SA 4.0**; wymaga oznaczenia autorstwa i zachowania share-alike. | [eBible — polsz](https://ebible.org/details.php?id=polsz) |
| 7 | **„Święta Biblia”** (Uwspółcześniona Biblia Gdańska, 2018, Fundacja Wrota Nadziei) jest udostępniona na **CC BY-ND 4.0**; wolno rozpowszechniać z oznaczeniem, ale **bez zmiany słów i interpunkcji**. | [eBible — polubg](https://ebible.org/bible/details.php?id=polubg) |
| 8 | Hymnary.org jest **indeksem**, a nie wolną bazą: prawa do poszczególnych utworów zależą od utworu; współczesne pieśni często są pod CCLI lub OneLicense. | [Hymnary FAQ](https://hymnary.org/faq) |
| 9 | **OpenChristianData** udostępnia kurację i metadane na **CC0-1.0**; zbiór `hymnary-pd` dotyczy hymnów w domenie publicznej. CC0 nie obejmuje automatycznie tekstów spoza tego zbioru. | [README hymnary-pd](https://github.com/OpenChristianData/open-christian-data/blob/main/data/hymns/hymnary-pd/README.md) |
| 10 | **ChordPro** to otwarty, tekstowy format zapisu tekstu z akordami; referencyjna implementacja jest na **Artistic License 2.0**. Licencja programu nie dotyczy praw do tekstów piosenek. | [chordpro.org](https://www.chordpro.org/), [GitHub](https://github.com/chordpro/chordpro) |
| 11 | **svguitar** (używany w aplikacji) jest na licencji **MIT**; w repo jest wersja **2.10.1**. | [GitHub](https://github.com/omnibrain/svguitar), `node_modules/svguitar/package.json` |
| 12 | **String Warrior** udostępnia trzy powierzchnie danych na **CC BY 4.0**; nie jest potwierdzone, że obejmuje to polskie pieśni kościelne. | [Licencja](https://stringwarrior.com/license) |
| 13 | **Chordonomicon** (arXiv 2410.22046) to zbiór ok. 666 tys. utworów i progresji na **CC BY 4.0**; licencja zbioru nie usuwa praw do tekstów ani nagrań. | [arXiv](https://arxiv.org/html/2410.22046v3) |

### 3.2 Brak potwierdzenia (wymaga kontaktu z właścicielem)

| Obszar | Czego nie wiemy |
| --- | --- |
| Teksty KEP | Czy istnieje zgoda na publikację tekstów modlitw w aplikacji komercyjnej lub bezpłatnej; trzeba zapytać Komisję ds. Kultu Bożego i Dyscypliny Sakramentów KEP. |
| Biblia Tysiąclecia | Warunki cytowania i publikacji fragmentów w aplikacji; wydawca: Pallottinum. |
| Śpiewnik Giszowca | Licencja na teksty, nuty i akordy; strona nie deklaruje licencji. |
| `spiewnik.wywrota.pl` | Licencja na 912 opracowań; brak deklaracji. |
| `rafalpiwowarczuk.pl` | Licencja na „darmowe” nuty i akordy; brak deklaracji. |
| `chords.pl` | Licencja na chwyty; brak deklaracji. |
| Śpiewnik Siedleckiego | Prawa do konkretnego wydania i opracowań redakcyjnych. |
| OpenSong | Pełna specyfikacja formatu i licencja przykładowej bazy. |

## 4. Mapa źródeł — co z czego bierzemy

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

## 5. Issue w tym katalogu

Wszystkie zadania są połączone w **jedno issue zbiorcze**:

| Plik | Tytuł | Priorytet | Wymaga ADR |
| --- | --- | --- | --- |
| [2026-10-25-tresci-spiewnik-modlitwy-akordy.md](2026-10-25-tresci-spiewnik-modlitwy-akordy.md) | Zebranie i weryfikacja pieśni religijnych, modlitw i akordów gitarowych | P0/P1 | tak |

Issue zawiera sekcje: rejestr źródeł i ADR, pieśni, akordy, modlitwy, import
i walidację, przegląd prawny oraz naprawę `ChordDiagram`.

## 6. Kolejność wykonania

```text
1. Rejestr + ADR (sekcja 6.1)
2. Przegląd prawny: zgody i decyzje (sekcja 6.6) — równolegle z 6.1
3. Pieśni (6.2) i modlitwy (6.4) — po ADR
4. Akordy (6.3) — równolegle z 6.2
5. Import i walidacja (6.5) — po ADR
6. Bug ChordDiagram (6.7) — niezależnie, może iść pierwszy
```

## 7. Jak utworzyć issue po akceptacji

```bash
gh issue create --repo pasjonatprogramowania/ordynariat-app \
  --title "[Treści] Zebranie i weryfikacja pieśni religijnych, modlitw i akordów gitarowych" \
  --label "warstwa:backend,warstwa:frontend,warstwa:dokumentacja,wymaga-ADR,bezpieczenstwo,faza:2-aplikacja-pielgrzyma,rozmiar:L" \
  --body-file "docs/backlog/issues/2026-10-25-tresci-spiewnik-modlitwy-akordy.md"
```

**Nie uruchamiaj tego polecenia bez zgody człowieka** (AGENTS.md § 3).
