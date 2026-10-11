# Backlog — przewodnik

> **Co ten plik opisuje:** sposób pracy z backlogiem. Treść zadań żyje w plikach epików
> (`docs/backlog/epiki/E<N>-*.md`), status pracy — w GitHub Issues.
> Zasady nadrzędne: [AGENTS.md](../../AGENTS.md) § 3 (zgoda człowieka na każdy zapis do
> GitHuba) i § 10.2 (backlog), [ADR-0006](../adr/0006-strategia-testow.md) (testy),
> [ADR-0009](../adr/0009-cicd-github-actions.md) (CI).
>
> **Stan plików epików sprawdzony 2026-10-11 (w trakcie pisania tego pliku):** istnieją
> `E2-frontend-pielgrzym.md`, `E3-panel-administratora.md`, `E4-pwa-wydajnosc.md`,
> `E6-jakosc-testow.md`, `E7-devops-wdrozenie.md` i `E8-bezpieczenstwo-dane.md` — ich
> tabele podsumowań deklarują razem **94 zadania**. Epiki **E1, E5, E9 nie mają jeszcze
> plików**; w tabelach poniżej ich zakres jest oznaczony jako *zadeklarowany* (wynika
> z ADR-ów i innych dokumentów),
> a nie *potwierdzony w pliku*. Nie zgaduję tytułów zadań, których jeszcze nie ma.
> Pliki epików powstawały w tym samym czasie co ten przewodnik — liczby zadań czytaj
> z tabel `Podsumowanie zadań` w plikach, a nie z tego akapitu.

---

## 1. Po co jest backlog

Backlog ma **dwa źródła prawdy** i jeden kierunek przepływu: **plik epiku → issue**.
Plik jest źródłem prawdy dla **treści**, issue — dla **pracy**.

| Co | Źródło prawdy | Kto zmienia | Jak |
| --- | --- | --- | --- |
| Treść zadania: cel, kontekst, pliki, kroki, kontrakt, testy, kryteria akceptacji, dowód, ADR, ryzyka | plik `docs/backlog/epiki/E<N>-*.md` | autor zadania | edycja pliku + Pull Request; zmiana trafia do issue przez `scripts/sync-issues.mjs` |
| Podsumowanie i kolejność: ID, tytuł, „Zależy od”, rozmiar, pliki | tabela `## Podsumowanie zadań` w pliku epiku; dla konkretnego zadania **pierwszeństwo ma pole `**Zależy od:**` z jego sekcji** | autor zadania | 5 kolumn w stałej kolejności; sekcja `## <ID> — <tytuł>` musi istnieć, bo tylko sekcje stają się issues (§ 6.3) |
| Status pracy: kto robi, na jakim etapie, komentarze, wklejony dowód, zamknięcie | GitHub Issue (repo `pasjonatprogramowania/ordynariat-app`) | osoba wykonująca zadanie | komentarz z postępem, odhaczone kryteria, dowód; zamknięcie dopiero po spełnieniu kryteriów |
| Decyzje architektoniczne (dlaczego tak, a nie inaczej) | `docs/adr/` | autor zmiany | nowy ADR **przed** kodem, osobny commit `docs(adr): ...` |
| Historia ustaleń między epikami | `docs/architecture/*.md` | autor zmiany | zmiana kontraktu wymaga ADR-a |

**Skrypt `scripts/sync-issues.mjs`** czyta pliki `docs/backlog/epiki/E<N>-*.md` i tworzy
z nich issues: jedno zadanie = jedno issue, tytuł `<ID> — <tytuł>`, treść = sekcja
`## <ID> — <tytuł>` (z nagłówkiem, zależnościami i linkiem do pliku źródłowego), etykiety
= epik + rozmiar + etykiety wynikające z treści (§ 5). Issues **nie są edytowane ręcznie
w treści merytorycznej** — poprawka opisu idzie do pliku epiku, a do issue tylko
komentarz i dowód. Powód: kolejny przebieg skryptu z `--force` utworzy issue na nowo
(§ 6), więc treść wpisana ręcznie w issue zostanie rozjechana z plikiem.

Praktyczna konsekwencja dla wykonawcy (AGENTS.md § 10.2): **zadanie jest skończone, gdy
wszystkie kryteria akceptacji z issue są spełnione i dowód jest wklejony** — nie wtedy,
gdy kod „wygląda dobrze”.

---

## 2. Struktura backlogu

### 2.1 Epiki — stan plików

| Epik | Plik | Prefix i zakres ID | Zadań | Zależy od epików | ADR-y | Stan |
| --- | --- | --- | --- | --- | --- | --- |
| **E1 — Fundament backendu** (PocketBase: kolekcje, migracje, hooki OTP, reguły dostępu) | w pliku docelowym: `E1-<nazwa>.md` | `B-01`..`B-14` | 14 (zakres zadeklarowany) | — | 0002, 0003, 0010 (wg [model-danych.md:4](../architecture/model-danych.md)), 0011 (hooki OTP, obraz, limity) | **brak pliku** |
| **E2 — Frontend aplikacji pielgrzyma** | [epiki/E2-frontend-pielgrzym.md](epiki/E2-frontend-pielgrzym.md) | `F-01`..`F-22` | 22 | E1 | 0001, 0003, 0004, 0005, 0007, 0008, 0010; **nowe ADR-y** dla F-04 (kontrakt warstwy danych) i F-17 (kafelki mapy, geolokalizacja) | plik istnieje (1313 linii) |
| **E3 — Panel administratora** | [epiki/E3-panel-administratora.md](epiki/E3-panel-administratora.md) | `E3-01`..`E3-14` | 14 | E1, E2 (F-01, F-05, F-08, F-09, F-10, F-13, F-15, F-17) | 0001, 0002, 0003, 0004, 0007, 0008, 0009, 0010; **nowe ADR-y** dla E3-10 (kafelki mapy — wspólny z F-17) i E3-13 (biblioteka XLSX) | plik istnieje (815 linii) |
| **E4 — PWA i wydajność** | [epiki/E4-pwa-wydajnosc.md](epiki/E4-pwa-wydajnosc.md) | `P-01`..`P-10` | 10 | E2 (F-01, F-02, F-04, F-06, F-10), E7 (D-05) | 0005, 0006, 0007, 0009, 0010; **nowy ADR** dla P-02 (self-host fontów i ikon) | plik istnieje (560 linii) |
| **E5 — Backend: dane, kalendarz i powiadomienia** (etykieta skryptu: `epik:E5-backend-dane`) | w pliku docelowym: `E5-<nazwa>.md` | `C-01`..`C-03` | 3 (zakres zadeklarowany) | E1 (wg tabeli `EPIC_DEPS` skryptu) | brak danych — wynikną z treści pliku; wiadomo z [E8:38](epiki/E8-bezpieczenstwo-dane.md) i [E8:52](epiki/E8-bezpieczenstwo-dane.md), że `C-01` to feed iCal, a `C-03` powiadomienia push, i że oba wymagają nowego ADR-a oraz wpisu w rejestrze RODO | **brak pliku** |
| **E6 — Jakość i testy** | [epiki/E6-jakosc-testow.md](epiki/E6-jakosc-testow.md) | `T-01`..`T-16` | 16 | E1, E2, E3, E4, E7 (D-01, D-05, D-14) | 0006 (główny), odwołania do 0001–0010 | plik istnieje (875 linii) |
| **E7 — DevOps i wdrożenie** | [epiki/E7-devops-wdrozenie.md](epiki/E7-devops-wdrozenie.md) | `D-01`..`D-18` (ADR-0009:125 deklaruje `D-01`..`D-20` — patrz § 2.3 pkt 2) | 18 | E2 (F-01), E3 (E3-01), E6 (T-01, T-02, T-10) | 0002, 0003, 0005, 0006, 0007, 0009 | plik istnieje (297 linii; autor dopisywał sekcje w trakcie odczytu) |
| **E8 — Bezpieczeństwo i dane** | [epiki/E8-bezpieczenstwo-dane.md](epiki/E8-bezpieczenstwo-dane.md) | `R-01`..`R-14` (ADR-0010:128 deklaruje `R-01`..`R-12` — patrz § 2.3 pkt 2) | 14 | E1 (B-02, B-03, B-06, B-07, B-08, B-11, B-14), E2 (F-04, F-10, F-11, F-14, F-17), E3 (E3-13, E3-14), E6 (T-06, T-08), E7 (D-04, D-17), E5 (C-01, C-03) | 0002, 0003, 0006, 0009, 0010, 0011, 0012 (planowany dla kanałów z E5 — patrz § 2.3 pkt 8) | plik istnieje (547 linii) |
| **E9 — Dokumentacja** | w pliku docelowym: `E9-<nazwa>.md` | brak zadeklarowanego zakresu; w treści E3 i E4 są odwołania do `N-02` (E4:133) i `N-07` (E3:637) | brak danych | — (wg `EPIC_DEPS`) | brak danych | **brak pliku** |

Uwagi do tabeli:

- Nazwa pliku po prefiksie `E<N>-` jest dowolna — skrypt wybiera pliki wzorcem
  `^E\d+-.*\.md$`, a numer epiku bierze z nagłówka `# E<n> — tytuł`. Wiążący jest
  nagłówek i tabela `Podsumowanie zadań`, nie nazwa pliku.
- Dla epików bez pliku kolumna „Zależy od epików” podaje mapowanie z tabeli `EPIC_DEPS`
  w skrypcie: `E1: []`, `E2: [E1]`, `E3: [E1]`, `E4: [E2]`, `E5: [E1]`,
  `E6: [E1, E2, E3]`, `E7: [E1]`, `E8: [E5]`, `E9: []`. Skrypt używa jej **tylko**
  dla zadań, które nie mają jawnego „Zależy od”: dopisuje im zależność od pierwszego
  zadania pierwszego epiku z listy (np. zadanie E6 bez zależności dostanie pierwsze
  zadanie E1). Dlatego zależność wpisujemy **jawnie** — mechanizm automatyczny jest
  wyłącznie siatką bezpieczeństwa.
- Rozkład rozmiarów w istniejących plikach: **L — 19 zadań, M — 40, S — 3**.
  Trzy zadania `S` to F-18, T-13, T-14; wszystko powyżej `L` (2–3 dni) musi być
  rozbite przed rozpoczęciem (§ 7).

### 2.2 Bramki: zadania, od których zależy najwięcej innych

Poniżej zadania mające **≥ 3 zależnych** w całym backlogu — to one dostają automatycznie
etykietę `blokuje-inne` i to od nich zależy kolejność etapów z § 8. Kolumna „Zależy od
niego” wymienia realne ID z tabel podsumowań.

| ID | Zadań zależnych | Kto zależy |
| --- | --- | --- |
| F-04 (`packages/api-client`) | 12 | F-06, F-07, F-08, F-12, F-14, F-15, F-17, F-19, E3-04, P-03, T-05, R-05 |
| F-01 (szkielet `apps/web`) | 11 | F-02, F-03, F-05, F-20, E3-01, P-01, P-02, P-09, T-01, D-01, D-03 |
| F-09 (kontekst pielgrzymki) | 7 | F-10, F-12, F-14, F-15, F-17, F-19, E3-03 |
| T-01 (konfiguracja Vitest) | 7 | T-02, T-03, T-05, T-13, T-15, D-05, D-06 |
| D-01 (docker-compose całego systemu) | 7 | T-02, T-10, D-02, D-03, D-04, D-05, D-15 |
| T-02 (harness PocketBase w Dockerze) | 6 | T-04, T-06, T-07, T-08, T-09, D-07 |
| F-06 (cache offline) | 5 | F-09, F-12, P-03, P-04, P-07 |
| E3-03 (przełącznik kontekstu w panelu) | 5 | E3-04, E3-06, E3-08, E3-09, E3-10 |
| E3-04 (tabela uczestników) | 5 | E3-05, E3-07, E3-12, E3-13, T-10 |
| P-01 (migracja na Workbox) | 5 | P-02, P-03, P-05, P-06, P-08 |
| F-02 (router history + 404) | 4 | F-07, P-01, P-09, T-10 |
| F-05 (`packages/ui`) | 4 | F-07, F-16, F-20, E3-01 |
| F-10 (formularz zapisu) | 5 | F-11, E3-14, P-04, T-10, R-02 |
| F-17 (mapa) | 4 | F-18, F-21, E3-10, R-07 |
| E3-01 (szkielet `apps/admin`) | 4 | E3-02, E3-03, D-01, D-03 |
| T-10 (konfiguracja Playwright E2E) | 4 | T-11, T-12, T-16, D-07 |
| D-06 (workflow CI) | 4 | D-07, D-08, D-09, D-17 |
| F-03 (`packages/shared`) | 3 | F-04, F-10, T-03 |
| F-07 (logowanie OTP) | 3 | F-08, F-21, T-10 |
| F-08 (sesja) | 3 | F-09, F-11, E3-02 |
| F-15 (śpiewnik) | 3 | F-16, F-21, E3-08 |
| E3-02 (guard roli `admin`) | 3 | E3-04, E3-06, E3-11 |
| D-05 (budżety i Lighthouse w CI) | 3 | P-08, T-15, D-06 |
| T-04 (strategia danych testowych) | 3 | T-06, T-08, T-14 |
| D-02 (Dockerfile API) | 3 | D-10, D-12, D-14 |
| D-10 (deploy na tag) | 3 | D-11, D-13, D-18 |
| D-15 (skrypt backupu) | 3 | D-10, D-16, D-18 |

Zadania poza tą tabelą (m.in. F-11, F-14, F-16, F-18, F-19, F-22, E3-05, E3-07..E3-14,
P-04, P-05, P-06, P-07, P-10, T-03, T-05, T-07, T-09, T-11..T-16, D-03, D-04, D-07, D-08,
D-10..D-16) nie blokują trzech innych zadań — można je wykonywać w dowolnej kolejności
po ich własnych zależnościach.

Liczby pochodzą z **tabel podsumowań** plików `E2`, `E3`, `E4`, `E6`, `E7` i `E8`
w stanie odczytu 2026-10-11 (pliki `E7` i `E8` były wtedy jeszcze dopisywane, więc
po ich ustabilizowaniu przelicz tabelę ponownie). Skrypt liczy zależnych **wyłącznie
z sekcji zadań, które już istnieją** — zadanie dopisane tylko do tabeli podsumowania
nie dostanie etykiety `blokuje-inne`, dopóki nie ma swojej sekcji `## <ID> — <tytuł>` (§ 6.3).

### 2.3 Uwagi o spójności — do rozstrzygnięcia przy dopisywaniu brakujących epików

Poniższe rozbieżności są **realne i sprawdzone w plikach**. Nie blokują generowania
issues, ale muszą być rozstrzygnięte, zanim powstaną pliki E1, E5, E8 i E9 (plik E7 już istnieje):

1. **Zakres E1:** ten przewodnik i zlecenie mówią o `B-01`..`B-14`, natomiast
   [model-danych.md:3](../architecture/model-danych.md) deklaruje `B-01`..`B-12`,
   a [ADR-0002:107](../adr/0002-backend-pocketbase.md) pisze ogólnie `B-01`..`B-0n`.
   Jedno z tych źródeł trzeba poprawić w tym samym PR-ze, w którym powstaje plik E1.
2. **Zakresy E6, E7 i E8:** [ADR-0006:102](../adr/0006-strategia-testow.md) i
   [docs/migracja/README.md:154](../migracja/README.md) mówią o `T-01`..`T-18`,
   a plik [E6](epiki/E6-jakosc-testow.md) definiuje `T-01`..`T-16`;
   [ADR-0009:125](../adr/0009-cicd-github-actions.md) mówi o `D-01`..`D-20`,
   a plik [E7](epiki/E7-devops-wdrozenie.md) definiuje `D-01`..`D-18`;
   [ADR-0010:128](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) mówi o
   `R-01`..`R-12`, a plik [E8](epiki/E8-bezpieczenstwo-dane.md) definiuje
   `R-01`..`R-14`. ADR-y są zatwierdzone i nie podlegają edycji — rozjazd rozstrzyga
   nowy ADR albo korekta planu migracji (`[PLANOWANE]` + link do issue).
3. **Nazwy kolekcji:** [E2:220](epiki/E2-frontend-pielgrzym.md) definiuje
   `COLLECTIONS.days = 'days'`, a [model-danych.md § 3.7](../architecture/model-danych.md)
   nazywa kolekcję `plan_days`. Rozstrzygnięcie należy do E1 (migracja) i musi być
   odzwierciedlone w `packages/shared` (F-03) **przed** pierwszym zapytaniem do API.
4. **Kolekcje nieobjęte modelem:** `COLLECTIONS` w E2 wymienia `news`, `documents`,
   `contact_persons` i `consents`, których nie ma w spisie kolekcji modelu danych
   (`model-danych.md` § 3 kończy się na `email_messages`). Część jest już rozstrzygnięta:
   `consents` **nie jest kolekcją** — zgody to pola rekordu `participants`
   (`consent_processing`, `consent_health`, `consent_image`, `consent_version`,
   `consent_at`, `consent_ip_hash`), co wprost ustala [E8/R-01](epiki/E8-bezpieczenstwo-dane.md)
   w kroku 6. Pozostają `news`, `documents` i `contact_persons`; kolekcja `news` jest
   jawnie **pytaniem otwartym** `B-12` ([model-danych.md:377](../architecture/model-danych.md)).
   Do rozstrzygnięcia w E1; E2 nie może wystartować z F-12/F-19 przed zamknięciem `B-12`.
5. **Relacja E6 ↔ E7 — ustalona, cyklu nie ma.** `D-05` zależy od `D-01` i `T-01`,
   a `T-15` zależy od `T-01` i `D-05`; kolejność to `T-01` → `D-05` → `T-15`.
   Pilnuj tego przy dopisywaniu zadań: skrypt przerywa pracę komunikatem
   `cykl zależności: ...`, jeśli ktoś odwróci strzałkę.
6. **Identyfikatory spoza konwencji:** ADR-y i plan migracji wspominają `K1`, `S1`,
   `A-01`..`A-12` i `K-01` (ADR-0001:96, ADR-0002:40,107, ADR-0003, ADR-0011:159,
   migracja/README.md:146,154,162). To **nie są** bieżące ID backlogu z § 4. Jeśli
   pojawią się w kolumnie „Zależy od”, skrypt zakończy pracę błędem
   `zależy od nieistniejącego "..."` — trzeba je przemapować na `B-*`/`D-*`.
8. **Kanały komunikacji z E5 wymagają nowej decyzji.** Feed iCal (`C-01`) i powiadomienia
   push (`C-03`) to nowe kategorie przetwarzania danych, których nie ma w rejestrze RODO.
   [E8/R-01, krok 2](epiki/E8-bezpieczenstwo-dane.md) nakazuje wpisać je do rejestru jako
   `[PLANOWANE]` z adnotacją „wymaga ADR-0012 i decyzji człowieka przed uruchomieniem”.
   Nie uruchamiaj tych funkcji, dopóki ADR nie zostanie zatwierdzony.
7. **Numeracja zadań backupu i przeglądu wersji (ADR-0011 vs E7):**
   [ADR-0011:159](../adr/0011-pocketbase-0-40-ustalenia.md) wskazuje backup w zadaniach
   `D-11`..`D-14`, a cykliczny przegląd wydań PocketBase w `D-16`. W pliku
   [E7](epiki/E7-devops-wdrozenie.md) numery są inne, ale **każde wymaganie ma
   właściciela**: `D-15` to skrypt backupu (Backups API + `sqlite3 .backup` +
   `rsync storage/`), `D-16` — szyfrowanie i retencja 7 dni / 4 tygodnie / 12 miesięcy,
   `D-17` — kwartalny test odtworzenia oraz Dependabot, CodeQL i skanowanie sekretów,
   `D-18` — monitoring, alerty, runbook **i cykliczny przegląd wydań PocketBase**.
   ADR-0011 jest zatwierdzony i nie podlega edycji, więc różnicę numerów trzeba
   odnotować nowym ADR-em albo adnotacją w `docs/architecture/operacje.md` — inaczej
   przy audycie nikt nie znajdzie zadania `D-16` z ADR-a.

---

## 3. Cykl życia zadania

### 3.1 Przebieg — od wyboru zadania do zamknięcia issue

| # | Krok | Co dokładnie robisz | Bramka / dowód |
| --- | --- | --- | --- |
| 1 | **Wybór zadania** | Otwierasz issue (albo sekcję w pliku epiku) i czytasz **„Zależy od”**. Sprawdzasz, że wszystkie zależności są **zamknięte** — inaczej praca jest marnowana. Bierzesz **jedno** zadanie; `blokuje-inne` bierzesz pierwsze, jeśli odblokowuje innych. | Lista zależności z issue + status każdej (`gh issue view <nr>`) |
| 2 | **Gałąź** | `git switch master && git pull` (odczyt zdalnego jest dozwolony bez zgody), potem `git switch -c feat/b-04-reguly-dostepu`. Wzorzec: `<typ>/<krótki-opis>` (AGENTS.md § 4.1). **Jedna gałąź = jedno zadanie**, nigdy `master`. | `git status` pokazuje gałąź roboczą, nie `master` |
| 3 | **ADR, jeśli wymagany** | Sprawdzasz pole **ADR:** w zadaniu. Jeśli zawiera `wymaga nowego ADR`, kopiujesz `docs/adr/0000-szablon.md` na kolejny wolny numer (indeks kończy się na `0011`, więc najbliższy wolny to `0012`), uzupełniasz wszystkie sekcje (bez „TBD”), dodajesz wiersz w [docs/adr/README.md](../adr/README.md) i commitujesz **przed kodem**: `docs(adr): 0012 <temat>`. | Commit ADR-a istnieje przed pierwszym commitem kodu |
| 4 | **Implementacja z TDD** | Dla logiki domenowej i hooków: najpierw **failujący** test, potem implementacja (AGENTS.md § 9.1). Dla nowej kolekcji obowiązkowo test reguł dostępu, w tym **negatywny** („A nie widzi danych B”). Testy nie wychodzą do sieci: e-mail przez atrapę `Mailer`, HTTP przez MSW, czas przez wstrzykiwany zegar. | Nowy test failuje przed implementacją (wklejony wynik), przechodzi po niej |
| 5 | **Bramka jakości** | `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` — **wszystkie cztery** (AGENTS.md § 9). Plus testy i polecenia z sekcji „Testy (obowiązkowe)” zadania. | Cztery zielone wyniki; jeśli coś nie przechodzi z powodu niezwiązanego z zadaniem — napisane wprost w raporcie |
| 6 | **Dowód** | Wklejasz do issue **polecenia i ich wynik**, nie parafrazę. Wzór: sekcja „Dowód wykonania (wymagany w PR)” w zadaniu. | Komenda + fragment wyjścia (§ 3.2) |
| 7 | **PR** | ⛔ `git push` i `gh pr create` wymagają **wyraźnej, jednorazowej zgody człowieka w tej samej rozmowie** (AGENTS.md § 3). Przed prośbą o zgodę pokazujesz: operację, repozytorium, gałąź, liczbę i treść commitów, zakres zmian, wynik testów, ryzyko i czego zgoda **nie** obejmuje. W opisie PR: `Closes #<nr>` oraz dowód. | Zgoda człowieka + zielone CI na PR |
| 8 | **Review** | Recenzent sprawdza kryteria akceptacji, test negatywny, brak `any`, brak heksów i `!important`, brak sekretów i danych osobowych. Poprawki po review = **nowy commit z opisem, co poprawiono** (nie `--amend` po wypchnięciu, nie commit „poprawki po review”). | Zatwierdzony review |
| 9 | **Merge** | Tylko przez Pull Request do `master` (gałąź chroniona, AGENTS.md § 4.3). ⛔ `gh pr merge` wymaga zgody człowieka. | Zielone CI + merge commit w `master` |
| 10 | **Zamknięcie issue** | ⛔ Zamknięcie to operacja na GitHubie. Zamykasz dopiero, gdy **wszystkie** kryteria akceptacji są odhaczone, a dowód wklejony w komentarzu (AGENTS.md § 10.2). Jeśli czegoś nie udało się zrobić — issue zostaje otwarte z listą braków. | Dowód w komentarzu + zamknięte issue |

### 3.2 Dowód wykonania — co jest dowodem, a co nie

**Trzy przykłady dobrego dowodu** (polecenie + fragment prawdziwego wyjścia + kontekst):

1. **Test jednostkowy/komponentowy:**
   `npm run test -w @ordynariat/web -- router` →
   wklejone `Test Files 3 passed (3)`, `Tests 24 passed (24)` oraz nazwy plików testów.
   Widać komendę, zakres i liczbę.
2. **Reguły dostępu — test negatywny (najważniejszy test projektu):**
   `docker compose up -d api && npm run test:integration -- access-rules` →
   wklejone `✓ participants: user A nie widzi rekordu pielgrzymki B (403)`,
   `Tests 12 passed (12)`. Do tego można dołączyć zrzut ekranu panelu z komunikatem
   „Brak dostępu”, ale **z adresem URL i podpisem**, czego dotyczy.
3. **Stan usługi po wdrożeniu lokalnym:**
   `docker compose exec api printenv TZ` → `UTC` oraz
   `curl -s -o /dev/null -w "%{http_code}" http://localhost:8090/api/health` → `200`.
   Dwie komendy, dwa wyniki, zero interpretacji.

**Trzy przykłady dowodu nieakceptowalnego:**

1. **Zapewnienie bez polecenia:** „powinno działać”, „zaimplementowano zgodnie
   z wymaganiami”, „prawdopodobnie przechodzi”. AGENTS.md § 2.3 wymienia te
   sformułowania jako zakazane — raport uznaje się za nieważny.
2. **„Testy przechodzą” bez wyjścia:** brak komendy, brak liczby testów, brak nazw
   plików. Nie da się odróżnić „24 passed” od „0 testów, 0 failed”.
3. **Zrzut ekranu bez kontekstu:** obrazek bez adresu URL, bez komendy, która go
   wywołała, i bez opisu, co ma być na nim widać. Nie da się go odtworzyć ani
   zweryfikować po zmianie kodu.

---

## 4. Konwencja identyfikatorów

| Prefix | Epik | Znaczenie | Przykład (realny, z plików) |
| --- | --- | --- | --- |
| `B-` | E1 | Backend: kolekcje, migracje, hooki OTP, reguły dostępu | `B-04` — reguły dostępu i test negatywny (cytowany w model-danych.md:39,313,379 i rodo.md:103); `B-11` — kolekcja `access_logs`; `B-12` — rozstrzygnięcie kolekcji `news` |
| `C-` | E5 | Kalendarz i powiadomienia (backend) | `C-01`; pliku jeszcze nie ma, więc nie znam tytułów zadań |
| `F-` | E2 | Frontend aplikacji pielgrzyma | `F-01` — szkielet `apps/web`; `F-07` — ekran logowania OTP; `F-21` — dostępność WCAG |
| `E3-` | E3 | Panel administratora | `E3-04` — tabela uczestników (`VDataTableServer`); `E3-13` — eksport CSV |
| `P-` | E4 | PWA i wydajność | `P-01` — migracja na `vite-plugin-pwa`; `P-08` — budżety i Lighthouse CI |
| `T-` | E6 | Jakość i testy | `T-02` — harness PocketBase w Dockerze; `T-06` — testy reguł dostępu |
| `D-` | E7 | DevOps: Docker, Caddy, CI, backup | `D-01` — środowisko compose dla testów; `D-04` — fallback SPA w Caddy; `D-05` — CI |
| `R-` | E8 | Bezpieczeństwo i RODO | `R-02` — zgody po stronie serwera; `R-08` — limity OTP na serwerze; `R-10` — procesor poczty |
| `N-` | E9 | Dokumentacja | `N-02` — procedura dodania fontu/ikony w `CONTRIBUTING.md`; `N-07` — przewodnik organizatora |

**Dlaczego panel administratora używa prefiksu `E3-`, a nie jednej litery.** Trzy powody,
wszystkie praktyczne:

1. Litery „oczywiste” dla panelu są już zajęte: `A-` opisuje w [ADR-0003](../adr/0003-auth-email-otp.md)
   i [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) zadania uwierzytelniania i hooków
   OTP (`A-01`..`A-12`), a `K-` obraz Dockera i kontrakt API (`K-01`, `K1`).
   Nowy prefix `A-` znaczyłby dwie różne rzeczy w jednym backlogu.
2. `E3-` jest jednoznaczne w tytule issue, w nazwie gałęzi i w `grep`: numer epiku
   widzisz od razu, bez zaglądania do tabeli.
3. Parser skryptu akceptuje prefix wieloznakowy (`[A-Z]-?\d+[A-Za-z0-9-]*`), więc
   `E3-04` działa tak samo jak `F-04` — nie wymagało to żadnej zmiany w narzędziach.

Zasady twarde:

- **ID jest unikalne w całym backlogu** (nie tylko w epiku). Skrypt przerywa pracę
  komunikatem `zduplikowane ID: ...`, jeśli to naruszysz.
- ID w tabeli `Podsumowanie zadań` i w nagłówku sekcji muszą być **identyczne**;
  skrypt scala je po ID, a różnica oznacza zadanie bez metadanych (rozmiar, zależności).
- Separator w nagłówku to **półpauza z odstępami**: `## F-04 — Tytuł` (skrypt
  akceptuje też zwykły dywiz, ale trzymamy się półpauzy).
- Każdy identyfikator w kolumnie „Zależy od” **musi istnieć** w którymś pliku epiku;
  brakujące ID zatrzymują cały przebieg (§ 6).

---

## 5. Etykiety GitHub

Etykiety tworzy **automatycznie skrypt** (`gh label create <nazwa> --color <kolor> --force`)
— nie zakładasz ich ręcznie. Kolory są zdefiniowane w tabeli `LABEL_COLORS`
w [scripts/sync-issues.mjs](../../scripts/sync-issues.mjs).

**Etykiety epików** (jedna na issue, wynika z numeru epiku):

| Etykieta | Kolor | Epik |
| --- | --- | --- |
| `epik:E1-fundament` | `35444C` | E1 — fundament backendu |
| `epik:E2-frontend-pielgrzym` | `1f6feb` | E2 — frontend pielgrzyma |
| `epik:E3-panel-admina` | `6f42c1` | E3 — panel administratora (uwaga: etykieta jest **krótsza** niż nazwa pliku epiku) |
| `epik:E4-pwa-wydajnosc` | `0e8a16` | E4 — PWA i wydajność |
| `epik:E5-backend-dane` | `b60205` | E5 — dane, kalendarz, powiadomienia |
| `epik:E6-jakosc-testy` | `fbca04` | E6 — jakość i testy |
| `epik:E7-devops` | `5319e7` | E7 — DevOps |
| `epik:E8-bezpieczenstwo` | `d93f0b` | E8 — bezpieczeństwo i RODO |
| `epik:E9-dokumentacja` | `0075ca` | E9 — dokumentacja |

**Etykiety przekrojowe** (dokładane warunkowo, na podstawie treści zadania):

| Etykieta | Kolor | Znaczenie | Warunek nadania (automatyczny) |
| --- | --- | --- | --- |
| `rozmiar:S` | `c2e0c6` | do 2 godzin — jedno polecenie, jeden plik, jedna asercja | rozmiar `S` w tabeli podsumowania |
| `rozmiar:M` | `fef2c0` | do 1 dnia — jeden ekran, jedna warstwa, jedna migracja | rozmiar `M` |
| `rozmiar:L` | `f9d0c4` | 2–3 dni — zadanie do podziału, jeśli urośnie (AGENTS.md § 13 pkt 7) | rozmiar `L` |
| `wymaga-ADR` | `b4a7d6` | najpierw decyzja (ADR), potem kod | pole `**ADR:**` zadania zawiera frazę „wymaga nowego ADR”. W obecnym backlogu dotyczy: **F-04, F-17, E3-10, E3-13, P-02** |
| `blokuje-inne` | `e99695` | od tego zadania zależą co najmniej 3 inne — bierz je pierwsze | liczba zadań z `Zależy od: <ID>` ≥ 3 (lista w § 2.2) |
| `dane-osobowe` | `d4c5f9` | zadanie dotyka RODO, danych osobowych lub danych o zdrowiu — wymaga szczególnej uwagi w review | treść zadania zawiera `RODO`, `dane osobowe` albo `zdrowi` |
| `dobry-start` | `7057ff` | zadanie dla nowej osoby: szkielet, konfiguracja, scaffold | tytuł zawiera `Parser`, `scaffold`, `szkielet` albo `konfiguracj` — w obecnym backlogu m.in. **F-01** („Szkielet apps/web...”) i **E3-01** („Szkielet apps/admin...”) |

Uwagi:

- `wymaga-ADR` czyta **wyłącznie pole `**ADR:**`** zadania. Wzmianka o potrzebnym ADR-ze
  w sekcji „Ryzyka / uwagi” **nie nada etykiety** — tak jest np. w F-11 i F-12 (eksport PDF
  wymaga nowej zależności, decyzja w Ryzykach). Przy planowaniu zakładaj, że takich decyzji
  jest więcej, niż widać po etykiecie: przejrzyj pole `**ADR:**` **i** „Ryzyka / uwagi”.
- Etykiety nie są usuwane ani aktualizowane przy ponownym przebiegu — skrypt pomija
  istniejące issue (§ 6), więc zmiana rozmiaru w pliku epiku **nie** zmieni etykiety
  na już utworzonym issue. Zmianę etykiety robisz ręcznie (⛔ operacja na GitHubie,
  wymaga zgody człowieka).
- Poza skryptem funkcjonuje etykieta `dlug-techniczny` — używana przy świadomym długu
  zapisywanym jako issue (AGENTS.md § 2.4), nie jest tworzona przez `sync-issues.mjs`.

---

## 6. Jak wygenerować issues

Polecenia (kolejność ma znaczenie):

```bash
# 1. Plan: nic nie wysyła, pokazuje listę zadań w kolejności topologicznej.
node scripts/sync-issues.mjs --dry-run

# 2. Zapis do GitHuba: wymaga jawnej zmiany środowiska i zgody człowieka (AGENTS.md § 3).
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs

# 3. Jedno zadanie (przydatne, gdy trzeba szybko odblokować kogoś).
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --only B-04

# 4. Świadome odtworzenie issue (patrz ostrzeżenie o --force niżej).
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --force
```

Windows/PowerShell: zmienną ustawiasz w tej samej linii, np.
`$env:ALLOW_GH_WRITE='1'; node scripts/sync-issues.mjs`.

### 6.1 Co dokładnie robi skrypt

| Mechanizm | Zachowanie |
| --- | --- |
| Tryb domyślny | `DRY = --dry-run LUB brak ALLOW_GH_WRITE=1`. Bez zmiennej środowiskowej skrypt **nie wykona ani jednego zapisu** — to realizacja AGENTS.md § 3 (zakaz operacji na GitHubie bez zgody człowieka). Na końcu wypisuje `tryb: DRY-RUN — nic nie wysłano`. |
| Walidacja przed zapisem | Sprawdza zduplikowane ID, istnienie każdego ID z „Zależy od” i znany numer epiku. Przy błędzie **nie tworzy niczego**, tylko wypisuje `BŁĘDY W BACKLOGU:` i kończy pracę z kodem wyjścia 1. |
| Kolejność | Zadania są sortowane topologicznie po zależnościach; cykl kończy pracę błędem `cykl zależności: ...` |
| Idempotencja | Wpis w `docs/backlog/.issues.json` (snapshot: numer i URL issue) pamięta, co już powstało. Zadanie obecne w snapshotcie jest **pomijane** (`= F-01  #12  (istnieje)`), więc wielokrotne uruchomienie nie tworzy duplikatów. Plik nie istnieje jeszcze w repozytorium — powstaje przy pierwszym przebiegu z zapisem. |
| `--only <ID>` | Tworzy wyłącznie wskazane zadanie (i tylko jego zależności „domyka” w treści, jeśli mają już numery). Nieznane ID kończy pracę komunikatem `Nie znaleziono zadania <ID>`. |
| `--force` | **Nie aktualizuje istniejącego issue** — pomija kontrolę duplikatu i tworzy **drugie** issue o tym samym tytule, a snapshot przepina na nowy numer. Stare issue zostaje osierocone. Używaj tylko świadomie (np. po ręcznym skasowaniu issue). |
| Wpinanie zależności | Issue powstaje z listą „Zależy od”, w której zależności bez numeru są opisane jako *(issue jeszcze nie utworzone)*. Po utworzeniu wszystkich issues druga pętla **patchuje treść** i podmienia je na `- [ ] #<nr> — \`ID\` tytuł`; fakt domknięcia zapisuje w snapshotcie (`deps_done`), żeby nie patchować w kółko. To dlatego issues trzeba tworzyć **wszystkie naraz**, a nie po kolei. |
| Etykiety | Przed utworzeniem issue zakłada brakujące etykiety (`gh label create ... --force`) — patrz § 5. |
| Czego skrypt NIE robi | Nie edytuje plików epików, nie tworzy PR-ów, nie zamyka issues, nie usuwa etykiet, nie poprawia treści istniejących issues. |

### 6.2 Walidacja zależności i plan — dowód z 2026-10-11 (stan przejściowy)

Pliki epików powstawały w tym samym czasie co ten przewodnik, więc liczby poniżej to
**migawka**, a nie wartość stała. Warto zobaczyć oba stany, bo pokazują, jak działa
walidacja i gdzie jest jej granica.

**Stan 1 — brakujące zależności (przed dopisaniem pliku E7).** Zadania z E4 i E6
odwoływały się do `D-01`, `D-05` i `D-14`, których nie definiował żaden plik. Skrypt
**nie utworzyłby wtedy żadnego issue** — i to jest zachowanie poprawne, nie błąd:

```text
$ node scripts/sync-issues.mjs --dry-run
BŁĘDY W BACKLOGU:
  - P-08: zależy od nieistniejącego "D-05"
  - T-02: zależy od nieistniejącego "D-01"
  - T-02: zależy od nieistniejącego "D-14"
  - T-10: zależy od nieistniejącego "D-01"
  - T-15: zależy od nieistniejącego "D-05"
(kod wyjścia 1, nic nie wysłano)
```

**Stan 2 — walidacja przechodzi, ale plan jest niepełny.** Po dopisaniu pliku E7
z sekcjami `D-01`..`D-05` (reszta tabeli jeszcze bez sekcji) przebieg kończy się
sukcesem i planuje **67 zadań**, choć tabele podsumowań deklarowały wtedy **78**:

```text
$ node scripts/sync-issues.mjs --dry-run
...
Epiki:
  E2: 22 zadań — Frontend aplikacji pielgrzyma
  E3: 14 zadań — Panel administratora
  E4: 10 zadań — PWA i wydajność
  E6: 16 zadań — Jakość i testy
  E7: 5 zadań — DevOps i wdrożenie

zadań razem: 67
tryb: DRY-RUN — nic nie wysłano
(kod wyjścia 0)
```

**Stan 3 — brakujący epik E1 (ostatni odczyt w dniu 2026-10-11).** Po dopisaniu pliku E8
z zadaniami `R-01`..`R-14` walidacja znów się zatrzymuje — tym razem na zależnościach
do E1, którego pliku jeszcze nie ma:

```text
$ node scripts/sync-issues.mjs --dry-run
BŁĘDY W BACKLOGU:
  - R-02: zależy od nieistniejącego "B-03"
  - R-03: zależy od nieistniejącego "B-03"
  - R-03: zależy od nieistniejącego "B-11"
  - R-04: zależy od nieistniejącego "B-14"
  - R-04: zależy od nieistniejącego "B-11"
  - R-05: zależy od nieistniejącego "B-02"
  - R-08: zależy od nieistniejącego "B-08"
  - R-08: zależy od nieistniejącego "B-07"
  - R-09: zależy od nieistniejącego "B-07"
  - R-11: zależy od nieistniejącego "B-06"
(kod wyjścia 1, nic nie wysłano)
```

Dopóki plik E1 nie istnieje, **żadne issue nie powstanie**: E8 zależy od siedmiu zadań
z E1 — `B-02`, `B-03`, `B-06`, `B-07`, `B-08`, `B-11`, `B-14` (w tym odczycie
walidacja zgłosiła 10 brakujących zależności).

**Trzy wnioski operacyjne:**

1. **Zielony `--dry-run` nie znaczy „backlog kompletny”.** Zadaniem staje się wyłącznie
   sekcja `## <ID> — <tytuł>`. Wiersz w tabeli `Podsumowanie zadań` bez sekcji jest
   **po cichu pomijany** — dlatego po każdym przebiegu porównaj liczbę z nagłówka
   `zadań razem` z liczbą wierszy w tabelach podsumowań wszystkich plików. Różnica to
   zadania, które nie powstaną.
2. **Zależności są walidowane względem sekcji, nie tabeli.** Jeśli zadanie istnieje tylko
   w tabeli, każde odwołanie do niego w „Zależy od” zatrzyma cały przebieg komunikatem
   `zależy od nieistniejącego "..."`.
3. **`--dry-run` trzeba uruchomić ponownie po każdej zmianie epików.** Pliki powstawały
   równolegle i każda dopisana sekcja oraz każda nowa zależność zmieniają wynik. Zielony
   przebieg sprzed godziny nie mówi nic o obecnym stanie — dowodem jest zawsze **ostatni**
   przebieg, wklejony do issue.

Kolejność prac przed pierwszym zapisem: **wszystkie pliki epików** (E1, E5, E9; E7 i E8
są już dopisane, ale mogą być jeszcze uzupełniane) → `--dry-run` do zielonego wyniku
i zgodnej liczby zadań → zgoda człowieka → `ALLOW_GH_WRITE=1`.

### 6.3 Pułapki

1. **Brak `gh` lub brak zalogowania** przerwie przebieg z zapisem. Sprawdzenie przed
   próbą: `gh auth status`.
2. **`--force` tworzy duplikaty** (patrz tabela wyżej) — nie używaj go do „odświeżenia”
   treści issue.
3. **Zmiana treści istniejącego issue wymaga decyzji człowieka.** Skrypt sam jej nie
   zrobi; ręczna edycja issue to operacja na GitHubie z AGENTS.md § 3.
4. **Kolejność plików ma znaczenie** dla automatycznych zależności międzyepikowych
   (`EPIC_DEPS`): zadanie bez jawnego „Zależy od” dostanie zależność od pierwszego
   zadania pierwszego epiku z listy. Nie polegaj na tym — wpisuj zależności jawnie.
5. **Uruchomienie z zapisem jest operacją na GitHubie.** Obowiązuje procedura z
   AGENTS.md § 3.3: najpierw pokaż człowiekowi wynik `--dry-run` (ile issues, o jakich
   tytułach, do jakiego repozytorium), potem poproś o zgodę, potem wykonaj.
6. **Wiersz w tabeli bez sekcji = zadanie, które nie powstanie.** Skrypt buduje listę
   zadań z nagłówków `## <ID> — <tytuł>`; tabela `Podsumowanie zadań` dostarcza tylko
   metadane (rozmiar, zależności). Nowe zadanie dopisuj **zawsze w dwóch miejscach**:
   wiersz w tabeli **i** sekcja z pełnym zestawem pól.
7. **Sekcja bez wiersza w tabeli** to sytuacja odwrotna: zadanie powstanie, ale rozmiar
   zostanie **wyliczony z liczby kroków** (`> 9` → `L`, `> 5` → `M`, inaczej `S`) —
   to zgadywanie, więc zawsze uzupełniaj tabelę.

---

## 7. Zasady rozbijania zadań

### 7.1 Rozmiar zadania

| Rozmiar | Budżet | Czym jest w praktyce | Kiedy dzielić |
| --- | --- | --- | --- |
| `S` | ≤ 2 h | jedna poprawka, jeden test, jedno pole, jedna litera w tłumaczeniu | gdy w trakcie okazuje się, że trzeba zmienić dwa obszary |
| `M` | ≤ 1 dzień | jeden ekran, jedno repozytorium, jedna migracja, jeden komponent | gdy kryteria akceptacji przekraczają 4 punkty |
| `L` | 2–3 dni | warstwa (`packages/shared`, `api-client`), skomplikowany ekran, zestaw CRUD | **z założenia kandydat do podziału** — jeśli w trakcie urośnie powyżej 3 dni, obowiązuje AGENTS.md § 13 pkt 7 (stop i pytanie) |

**Reguła dwóch godzin (praktyczna):** jeśli nie umiesz jednym zdaniem opisać polecenia,
które udowodni wykonanie zadania, zadanie jest za duże. Drugi sygnał: nie umiesz zamknąć
pracy w jednym PR-ze bez psucia zielonego `npm run build`.

Inne sygnały, że zadanie trzeba rozbić **przed** startem:

- w kolumnie „Zależy od” są więcej niż 2 zależności,
- zadanie dotyka więcej niż jednej aplikacji (`apps/web` + `apps/admin`) albo więcej niż
  dwóch paczek,
- zawiera więcej niż jedną migrację schematu,
- lista kryteriów akceptacji ma więcej niż 5 pozycji albo zawiera słowo „oraz” w połowie,
- opis nie mieści się w jednym ekranie diff-a (orientacyjnie > 400 zmienionych linii).

### 7.2 Nowe odkrycie w trakcie zadania

Zasada nadrzędna (AGENTS.md § 2.1): **zakaz „przy okazji”**. Znaleziony problem nie
znika i nie jest naprawiany po cichu — staje się **nowym zadaniem**.

Procedura:

1. **Zatrzymaj się** i zapisz, co odkryłeś: plik:linia, objaw, dlaczego to nie należy do
   bieżącego zadania.
2. **Dokończ bieżące zadanie** w jego zakresie (albo zgłoś człowiekowi, że jest większe
   niż opisane — AGENTS.md § 13 pkt 7) i doprowadź gałąź do zielonej bramki.
3. **Dodaj nowe zadanie do pliku epiku**: nowy numer (kolejny wolny w epiku), sekcja
   `## <ID> — <tytuł>` z kompletnym zestawem pól (Cel, Kontekst z cytatem `plik:linia`,
   Zależy od, Pliki do zmiany, Kroki, Kontrakt, Testy, Kryteria akceptacji, Dowód, ADR,
   Ryzyka) **oraz** wiersz w tabeli `Podsumowanie zadań`.
4. **Ustal relację z bieżącym zadaniem**: jeśli nowe zadanie jest warunkiem koniecznym —
   dopisz jego ID do kolumny „Zależy od” zadania bieżącego; jeśli jest niezależne —
   zostaw jako osobny wiersz bez zależności.
5. **Zweryfikuj plik**: `node scripts/sync-issues.mjs --dry-run`. Czerwony wynik oznacza
   literówkę w ID albo zależność do zadania, którego nie ma — popraw i powtórz.
6. **Zgłoś issue**: poproś człowieka o zgodę i uruchom
   `ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --only <nowe ID>` — bez tego nowe
   zadanie istnieje tylko w pliku i nikt go nie znajdzie w Issues.

Czego **nie wolno**:

- dopisywać pracy do bieżącego PR-a „bo to blisko” (AGENTS.md § 2.1),
- zostawiać `// TODO` bez numeru issue — dopuszczalna jest tylko forma
  `// ponytail: <co odroczone> — <dlaczego> — issue #123` (AGENTS.md § 2.4),
- rozszerzać zakresu zadania bez aktualizacji jego kryteriów akceptacji i dowodu,
- dzielić zadania „po fakcie”, gdy połowa jest już zrobiona i nie ma testu —
  najpierw domknij działający wycinek, potem twórz nowe zadanie.

---

## 8. Kolejność realizacji (roadmapa)

Kolejność wynika z realnych zależności z tabel podsumowań (§ 2.2) i z bramek opisanych
w epikach. Każdy etap ma **bramkę wejścia** (czego potrzebuje) i **bramkę wyjścia**
(co musi być udowodnione, żeby iść dalej).

**Etap 0 — decyzje przed kodem (równolegle z etapem 1).**
Zadania z etykietą `wymaga-ADR` nie mogą się zacząć bez zatwierdzonego ADR-a:
`F-04` (kontrakt warstwy danych: `Result`, timeout 3 s, polityka retry, zakaz cache'owania
danych osobowych), `F-17` + `E3-10` (dostawca kafelków mapy i przetwarzanie danych
lokalizacyjnych), `P-02` (self-host fontów i ikon), `E3-13` (biblioteka XLSX — do czasu
ADR-a dostarczamy CSV). Nowe ADR-y dostają kolejne wolne numery od `0012`; numer `0012`
jest już zarezerwowany w [E8](epiki/E8-bezpieczenstwo-dane.md) dla kanałów komunikacji
z E5 (feed iCal `C-01`, powiadomienia push `C-03`) — ostateczny numer zależy od
kolejności zatwierdzania (ADR-y numeruje się w kolejności powstawania).
*Równolegle:* można to robić razem z etapem 1 — decyzje nie zależą od kodu backendu.

**Etap 1 — backend (E1).**
Zadania `B-01`..`B-14`; twarde bramki: `B-04` (reguły dostępu — wymaga testu
integracyjnego, bo składnia reguł PocketBase jest projektem intencji, nie sprawdzonym
kodem) i `B-11` (kolekcja `access_logs`). Po drodze muszą się rozstrzygnąć pytania
otwarte modelu danych: `B-06` (struktura `lines`), `B-10` (`favorites.item_id`),
`B-12` (kolekcja `news`).
*Bramka wyjścia:* migracje przechodzą na czystej bazie (`T-07`), reguły dostępu mają test
negatywny (`T-06`), OTP działa end-to-end z hookiem `onRecordRequestOTPRequest`
(ADR-0011 pkt 5) i limitami per e-mail (ADR-0011 pkt 4).
*Dodatkowo:* plik E1 musi **nazwać i zdefiniować** siedem zadań, od których zależy cały
E8: `B-02`, `B-03`, `B-06`, `B-07`, `B-08`, `B-11`, `B-14`. Bez nich E8 nie ruszy,
a skrypt nie wygeneruje issues (§ 6.2).
*Równolegle:* nic z E7 nie może wystartować przed etapem 2 — `D-01` (compose z `api`,
`web`, `admin`, `caddy`) zależy od `F-01` i `E3-01`. Testy integracyjne (`T-02`)
ruszają dopiero po `D-01` i `D-14`, czyli po szkieletach obu aplikacji.

**Etap 2 — fundament frontendu i paczek (E2, część 1).**
`F-01` (szkielet `apps/web`) → równolegle `F-03` (`packages/shared`) i `F-05`
(`packages/ui`) → `F-04` (`packages/api-client`, po zatwierdzeniu ADR-a z etapu 0) →
`F-02` (router). `F-01`, `F-03`, `F-05` są bramkami dla większości dalszych zadań
(§ 2.2), więc nie warto ich rozciągać.
*Bramka wyjścia:* `npm run build` z budżetem initial JS < 250 kB gzip, typy współdzielone
w jednym miejscu, `packages/shared` bez zależności od Vue.
*Równolegle:* `T-01` (konfiguracja Vitest) startuje natychmiast po `F-01`. CI
(`D-05` → `D-06` → `D-07`) wymaga dodatkowo `D-01`, czyli szkieletu panelu
(`E3-01`) — pierwszy workflow CI powstaje więc realnie na granicy etapów 2 i 5.

**Etap 3 — logowanie, sesja, kontekst pielgrzymki (E2, część 2).**
`F-07` (OTP: po `F-02`, `F-04`, `F-05`; limity serwerowe z `R-08`) → `F-08` (sesja) →
`F-06` (cache offline) i `F-09` (kontekst pielgrzymki). To najwęższe gardło projektu:
`F-09` jest wymagane przez 7 zadań, a `F-06` przez 5.
*Równolegle:* `T-05` (MSW), `T-03` (fabryki), `E3-01` (szkielet panelu — po `F-01` i `F-05`).

**Etap 4 — ekrany pielgrzyma (E2, część 3).**
Po `F-09` można równolegle prowadzić: `F-12` → `F-13` (plan), `F-14` (modlitwy), `F-15` →
`F-16` (śpiewnik), `F-17` → `F-18` (mapa), `F-19` (kontakt/aktualności/dokumenty),
`F-10` → `F-11` (zapis i konto). Kolejność merytoryczna z planu migracji: **śpiewnik
pierwszy** (najprostszy model danych), potem plan, na końcu mapa i geolokalizacja.
*Bramka wyjścia:* każda trasa działa po odświeżeniu (deep link), brak importów z
`legacy/**`, stan offline/ładowanie/błąd pokryty testami.

**Etap 5 — panel administratora (E3) i PWA (E4) — dwie równoległe ścieżki.**
Ścieżka panelu: `E3-01` → `E3-02` (po `F-08`) i `E3-03` (po `F-09`) → `E3-04` (po `F-04`)
→ `E3-05`..`E3-14`. `E3-03` i `E3-04` są bramkami dla całej reszty panelu.
Ścieżka PWA: `P-01` (po `F-01`, `F-02`) → `P-02`, `P-05`, `P-06` oraz `P-03` (po `F-04`,
`F-06`) → `P-04` (po `F-10`), `P-07`, `P-08`, `P-09`, `P-10`.
*Bramka wejścia dla obu:* ukończony etap 3. *Bramka wyjścia:* panel działa pod `/admin/`
z fallbackiem SPA (`D-04`), offline pokryty testem `T-11`, budżety `P-08` zielone,
żadna odpowiedź z danymi osobowymi nie trafia do Cache Storage.
*Dodatkowo:* ukończony `E3-01` odblokowuje `D-01` i `D-03` (compose i obrazy obu
aplikacji), a `D-04` jest warunkiem akceptacji `F-02` i `E3-01` — to najkrótsza droga
do uruchomienia całości przez `http://localhost:8080`.
*Równolegle:* `E3-*` i `P-*` nie dzielą plików (poza `packages/api-client` — `E3-04`
i `P-03`/P-04 czytają, ale nie piszą w tych samych plikach), więc mogą iść jednocześnie.

**Etap 6 — bramki jakości, bezpieczeństwo i dokumentacja (E6, E7, E8, E9) — równolegle.**
- **E6 (testy):** `T-01` → `T-02` (wymaga `D-01`, `D-14`) → `T-04` → `T-06` (reguły
  dostępu, w tym negatywne), `T-07` (migracje), `T-08` (OTP); `T-10` (E2E, wymaga
  `F-02`, `F-07`, `F-10`, `E3-04`, `D-01`) → `T-11`, `T-12`, `T-16`; `T-15` (próg
  pokrycia, wymaga `D-05`).
- **E7 (DevOps i wdrożenie, `D-01`..`D-18`):** `D-01` (compose) → `D-02` (Dockerfile API:
  PocketBase 0.40.5 z pinem i sumą SHA256), `D-03` (obrazy web i admin), `D-04`
  (Caddyfile: HTTPS, fallback SPA, blokada `/_/` — **warunek akceptacji** `F-02` i
  `E3-01`), `D-14` (idempotentne migracje przy starcie); `D-05` (budżety i Lighthouse
  w CI) → `D-06` (workflow CI) → `D-07` (joby integracyjne i E2E), `D-08` (ochrona
  `master`), `D-09` (szablon PR i konwencje commitów), `D-17` (kwartalny test
  odtworzenia backupu oraz Dependabot, CodeQL i skan sekretów); `D-12` (obrazy do
  `ghcr.io`), `D-10` (deploy na tag: backup przed, smoke test po) → `D-11` (rollback
  przez tag), `D-13` (staging), `D-18` (monitoring, alerty, runbook i cykliczny
  przegląd wydań PocketBase); `D-15` (skrypt backupu) → `D-16` (szyfrowanie i retencja
  7 dni / 4 tygodnie / 12 miesięcy).
- **E8 (bezpieczeństwo i dane, `R-01`..`R-14`):** `R-01` (domknięcie rejestru RODO —
  punkt startowy, bez zależności), `R-02` (zgody z wersją treści, czasem UTC i skrótem
  IP — wymagane, żeby `F-10` był zgodny z RODO), `R-03` (retencja: **najpierw raport,
  potem usunięcie**, 30 dni karencji), `R-04` (prawa osób: dostęp, sprostowanie, eksport
  JSON, usunięcie konta), `R-05` (maskowanie danych i zakaz kodów OTP w logach),
  `R-06` (nagłówki bezpieczeństwa w Caddy, po `D-04`), `R-07` (ochrona przed XSS:
  popupy mapy, zakaz `v-html`, sanityzacja treści), `R-08`/`R-09` (limity OTP i brak
  enumeracji kont — domykają `F-07`), `R-11` (przegląd reguł dostępu i testy
  wielodostępności — zabezpieczenie, którego **nie zastąpi** guard kliencki `E3-02`),
  `R-10` (dostawca poczty, SPF/DKIM/DMARC i umowa powierzenia — **blokada produkcji**),
  `R-12` (skan podatności, po `D-17`), `R-13` (procedura incydentów), `R-14`
  (rotacja sekretów).
- **E9 (dokumentacja):** `N-02` (procedury w `CONTRIBUTING.md`, m.in. dodanie fontu/ikony
  i wyrejestrowanie starego service workera), `N-07` (przewodnik organizatora — po E3);
  dokumentacja idzie **w tym samym PR-ze** co zmiana, nie „kiedyś”.
*Równolegle:* cztery ścieżki, każda startuje od swojego triggera; nie ma między nimi
konfliktu plików poza `package.json` (root) i `.github/workflows/ci.yml` — te dwa pliki
zmieniaj w jednym zadaniu naraz.

**Etap 7 — domknięcie (E2 końcówka + E4 budżety + E9).**
`F-20` → `F-21` → `F-22` (ustawienia, dostępność, i18n), `P-08`/`P-10` (budżety i pomiar),
`T-12` (axe-core 0 naruszeń serious i critical), `T-16` (wydajność w CI).
*Bramka wyjścia:* cztery polecenia z AGENTS.md § 9 zielone, brak naruszeń a11y, budżety
spełnione.

**Etap 8 — przed produkcją.**
`R-10` (dostawca poczty, SPF/DKIM/DMARC i umowa powierzenia — **na dziś nie wybrano
dostawcy, co jest blokadą uruchomienia produkcji**), `R-13` (procedura incydentów),
`R-14` (rotacja sekretów), `R-01` (rejestr RODO domknięty, z wpisami `[PLANOWANE]`
dla `C-01`/`C-03`), `D-15`/`D-16`/`D-17` (backup: skrypt, szyfrowanie, retencja 7/4/12,
kwartalny test odtworzenia), `D-10`/`D-11` (wdrożenie i rollback), `D-13` (staging),
`D-18` (monitoring, alerty, runbook i przegląd wydań PocketBase), `D-12` (obrazy do
`ghcr.io`), `R-03` (retencja z raportem), usunięcie `legacy/` razem z aktualizacją
dokumentacji (plan migracji § 8).
**Numeracja:** ADR-0011:126 i :159 wiążą przegląd wydań PocketBase z `D-16`, a w pliku E7
`D-16` to szyfrowanie backupów — wymaganie ma właściciela w `D-18`, ale różnicę numerów
trzeba odnotować (§ 2.3 pkt 7).
⛔ Wszystkie operacje na GitHubie (push, PR, tag, wydanie) wymagają zgody człowieka.

**Co można robić równolegle — w skrócie:** E3 i E4 po etapie 3; w E2 po `F-09` równolegle
plan, modlitwy, śpiewnik, mapa i kontakt; w E4 po `P-01` równolegle `P-02`, `P-05`,
`P-06`; E7 startuje po `F-01` i `E3-01`; E6 po `F-01` (`T-01`) i `D-01`; E8 po E1,
a jego późniejsze zadania po E2/E3/E6/E7; E9 nie ma zależności technicznych, ale
dokumentuje zmiany w **tym samym** PR-ze, więc idzie równolegle z każdym etapem.
**Czego nie można zrównoleglać:** `F-04` przed `F-03`; `F-09` przed `F-08`; `T-02`
przed `D-01`/`D-14`; `D-01` przed `F-01`/`E3-01`; `D-05` przed `D-01`/`T-01`;
`E3-04` przed `E3-02`/`E3-03`/`F-04`; `T-06` przed `T-02`/`T-04`;
`D-09` przed `D-02`/`D-03`/`D-11`/`D-15`.

---

## 9. Czego NIE ma w backlogu (świadomie)

Te rzeczy **nie mają zadań** i nie należy ich „dorabiać” po cichu w trakcie prac.
Każda ma zapisany warunek powrotu do tematu — wtedy powstaje nowe zadanie i, jeśli
zmienia kontrakty, nowy ADR.
**Uwaga:** powiadomienia push **nie** należą do tej listy — są zadaniem `C-03` w E5,
ale wymagają zatwierdzonego ADR-a (`0012`) i wpisu w rejestrze RODO (§ 2.3 pkt 8).

| Poza backlogiem | Dlaczego świadomie | Kiedy wracamy do tematu |
| --- | --- | --- |
| **Osobna kolekcja `consents`** | Świadomie odrzucona: zgody są **polami rekordu `participants`** (`consent_processing`, `consent_health`, `consent_image` + wersja treści, czas, skrót IP) — jedno źródło prawdy to `model-danych.md` § 3.4, potwierdza to [E8/R-01](epiki/E8-bezpieczenstwo-dane.md) w kroku 6 | gdy pojawi się wymóg niezależnego cyklu życia zgody (np. zgody ważne między pielgrzymkami, z pełną historią) — wymaga nowego ADR-a |
| **Zewnętrzna analityka i telemetria** | AGENTS.md § 5 zakazuje wywołań do zewnętrznych API bez zgody użytkownika; pomiar wydajności (`P-10`) zostaje lokalnie | gdy powstanie własny, zgodny z RODO kanał pomiaru i zapadnie decyzja człowieka (nowy ADR) |
| **Wersja angielska interfejsu i treści** | ADR-0008: tłumaczenie bez odbiorcy to praca bez wartości; i18n jest przygotowane, brakuje tylko `en.json` | gdy pojawi się pielgrzymka międzynarodowa (`docs/architecture/README.md` § 9) |
| **Aplikacje natywne (Capacitor, React Native)** | ADR-0005 (rozważone alternatywy): podwaja koszt utrzymania, wymaga sklepów i procesu wydawniczego, a wymaganie brzmi „webowa SPA dostępna jako PWA” | gdy pojawi się wymóg dystrybucji ze sklepu albo funkcja niedostępna w PWA |
| **Migracja na PostgreSQL / Supabase** | ADR-0002 i `docs/recon/04-backend-eval.md` § 4: przy tej skali PocketBase wygrywa jednym kontenerem i wolumenem; SQLite ma jednego zapisującego | gdy potrzebna będzie analityka SQL/BI, setki równoległych zapisów, HA/redundancja albo zespół z kompetencjami Postgresa i maszyną 8 GB RAM (recon/04 § 4) |
| **Eksport XLSX i PDF** | Wymaga nowej zależności i ADR-a; do czasu decyzji dostarczamy CSV (`E3-13`) i JSON/druk przeglądarki (`F-11`, `F-12`) | gdy ADR na bibliotekę XLSX/PDF zostanie zatwierdzony |
| **Panel `/_/` jako narzędzie organizatora** | ADR-0011 pkt 7: superuser ignoruje wszystkie reguły dostępu, więc omija cały model bezpieczeństwa; organizatorzy pracują w `apps/admin` | nie wraca — dostęp do `/_/` zostaje techniczny (tunel SSH, `respond 404` w Caddy) |
| **Odzyskiwanie konta i hasła** | ADR-0003: jedynym kanałem jest kod OTP na e-mail; nie ma haseł ani resetu hasła | gdy zgłoszenia „straciłem dostęp do skrzynki” staną się częste (`docs/architecture/README.md` § 9) |
| **Role ponad `user` i `admin`** (np. koordynator grupy) | `model-danych.md` § 2 definiuje dokładnie dwie role; trzecia rola zmienia reguły dostępu wszystkich kolekcji | gdy pojawi się realna potrzeba delegowania uprawnień w obrębie jednej pielgrzymki — wymaga nowego ADR-a |
| **Ciągła replikacja bazy (Litestream)** | ADR-0011 pkt 3: dwuwariantowy backup (Backups API + kopia wolumenu) wystarcza i jest tańszy w utrzymaniu | gdy okaże się, że kopia dobowa nie spełnia wymaganego RPO |
| **Przepisanie historii gita (usunięcie ZIP-a z mockupami z historii)** | Plan migracji § 9: operacja nieodwracalna, wymaga `--force` i zgody człowieka; usunięcie pliku z HEAD wystarcza | przy etapie 8, razem z usunięciem `legacy/` — jako jedna decyzja człowieka |

---

## 10. Powiązane dokumenty

| Dokument | Czego dotyczy |
| --- | --- |
| [AGENTS.md](../../AGENTS.md) | Zasady pracy agentów: § 3 (zgoda na operacje GitHub), § 9 (bramka jakości), § 10 (ADR i backlog) |
| [docs/adr/README.md](../adr/README.md) | Indeks decyzji architektonicznych i procedura dodania ADR-a |
| [ADR-0006](../adr/0006-strategia-testow.md) | Piramida testów, MSW, Playwright, axe, pokrycie ≥ 70% |
| [ADR-0009](../adr/0009-cicd-github-actions.md) | CI/CD, Docker Compose, fallback SPA, backup |
| [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) | Dane osobowe, retencja, logowanie dostępu, backupy |
| [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) | Ustalenia PocketBase 0.40.5: wersja, brak `backup` w CLI, limity OTP, hook rejestracji, panel `/_/` |
| [docs/architecture/model-danych.md](../architecture/model-danych.md) | Kolekcje, pola, reguły dostępu, pytania otwarte (`B-04`, `B-06`, `B-10`, `B-12`) |
| [docs/architecture/rodo.md](../architecture/rodo.md) | Rejestr czynności przetwarzania, retencja, prawa osób |
| [docs/architecture/operacje.md](../architecture/operacje.md) | Wdrożenie, backup, rollback, healthcheck |
| [docs/recon/01-frontend-audit.md](../recon/01-frontend-audit.md) | Audyt prototypu: 24 pozycje długu technicznego i mapa migracji |
| [docs/recon/04-backend-eval.md](../recon/04-backend-eval.md) | Weryfikacja PocketBase 0.40.5 i warunki powrotu do Postgresa |
| [docs/migracja/README.md](../migracja/README.md) | Plan wykonawczy migracji prototypu: 8 etapów z bramkami |
| [scripts/sync-issues.mjs](../../scripts/sync-issues.mjs) | Generator issues z plików epików (`--dry-run`, `ALLOW_GH_WRITE=1`, `--only`, `--force`) |
| [CONTRIBUTING.md](../../CONTRIBUTING.md) | To samo dla ludzi, z poleceniami bash i PowerShell |
