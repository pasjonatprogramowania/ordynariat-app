# Backlog — przewodnik

> **Co ten plik opisuje:** jak pracować z backlogiem. **Zadania do wykonania** są w
> `docs/backlog/zadania/` (20 pakietów roboczych), **szczegółowe specyfikacje** —
> w `docs/backlog/epiki/` (121 zadań), a **status pracy** — w GitHub Issues.
> Zasady nadrzędne: [AGENTS.md](../../AGENTS.md) § 3 (zgoda człowieka na każdy zapis do
> GitHuba) i § 10.2 (backlog), [ADR-0006](../adr/0006-strategia-testow.md) (testy),
> [ADR-0009](../adr/0009-cicd-github-actions.md) (CI).

---

## 1. Po co jest backlog

Backlog ma **trzy warstwy** i jeden kierunek przepływu: **epik → pakiet → issue**.

| Warstwa | Plik | Po co istnieje | Kto zmienia |
| --- | --- | --- | --- |
| **Epik** — szczegółowa specyfikacja | `docs/backlog/epiki/E<N>-*.md` | Pełny opis jednego zadania: cel, kontekst z cytowanym `plik:linia`, tabela plików, numerowane kroki, kontrakt, testy z przypadkiem negatywnym, kryteria akceptacji, dowód wykonania, ADR, ryzyka. **Tu zaglądasz, gdy siadasz do pracy.** | autor zadania |
| **Pakiet** — zadanie robocze | `docs/backlog/zadania/P-NN.md` | Jedno GitHub Issue. Zawiera listę kontrolną konkretnych zadań z epików. **To jest jednostka, którą bierzesz do realizacji.** | autor zadania |
| **Issue** — status pracy | GitHub, repo `pasjonatprogramowania/ordynariat-app` | Kto robi, na jakim etapie, komentarze, wklejony dowód, zamknięcie | wykonawca zadania |

**Dlaczego tak, a nie „jedno zadanie = jedno issue”.** Szczegółowych specyfikacji jest 121.
Tyle issues na starcie projektu jest nieczytelne: tablica robi się nieprzejrzysta, a żadne
z pojedynczych zadań nie daje działającej funkcji. Dlatego łączymy je w **20 pakietów
roboczych** — każdy obejmuje spójny obszar i kończy się czymś, co da się pokazać.
**Nie tracimy przy tym szczegółów:** każde zadanie z epiku należy do dokładnie jednego
pakietu, a skrypt pilnuje tego liczbowo (suma pozycji na listach kontrolnych musi równać
się liczbie sekcji w epikach — patrz § 6.1).

| Co | Źródło prawdy | Jak trafia dalej |
| --- | --- | --- |
| Treść pakietu: cel, zakres, kryteria akceptacji | `docs/backlog/zadania/P-NN.md` | `scripts/sync-issues.mjs` tworzy issue |
| Szczegóły realizacji: kroki, pliki, testy, dowód | `docs/backlog/epiki/E<N>-*.md` | linkowane z listy kontrolnej pakietu; **nie duplikowane** |
| Status pracy, komentarze, dowód | GitHub Issue | komentarz + odhaczone kryteria; zamknięcie po spełnieniu kryteriów |
| Decyzje architektoniczne | `docs/adr/` | nowy ADR **przed** kodem, osobny commit `docs(adr): ...` |

Praktyczna konsekwencja dla wykonawcy (AGENTS.md § 10.2): **pakiet jest skończony, gdy
wszystkie pozycje listy kontrolnej są odhaczone, a dowód jest wklejony do issue** — nie
wtedy, gdy kod „wygląda dobrze”.

---

## 2. Struktura backlogu

### 2.1 Pakiety robocze (to staje się issues)

| ID | Pakiet | Faza | Warstwa | Zadań w środku | Zależy od |
| --- | --- | --- | --- | --- | --- |
| `Z-01` | Backend PocketBase: obraz, migracje 14 kolekcji, reguły dostępu | 1 (E1) | `backend` | 6 | — |
| `Z-02` | Logowanie OTP: rejestracja konta, limity, szablony, SMTP | 1 (E1) | `backend` | 3 | Z-01 |
| `Z-03` | Zapis na pielgrzymkę: walidacje, rejestr RODO, seed, testy migracji | 1 (E1) | `backend` | 5 | Z-01, Z-02 |
| `Z-04` | Aplikacja pielgrzyma: szkielet, router, motyw, biblioteki wspólne | 2 (E2) | `frontend` | 5 | Z-01–Z-03 |
| `Z-05` | Warstwa danych offline, sesja i wybór pielgrzymki | 2 (E2) | `frontend` | 3 | Z-01–Z-03 |
| `Z-06` | Logowanie, zapis na pielgrzymkę i konto pielgrzyma | 2 (E2) | `frontend, backend` | 3 | Z-01–Z-03 |
| `Z-07` | Treści pielgrzymki: plan, wydarzenia, modlitwy, śpiewnik | 2 (E2) | `frontend` | 5 | Z-01–Z-03 |
| `Z-08` | Mapa, punkty, kontakt i dostępność WCAG 2.1 AA | 2 (E2) | `frontend, backend` | 4 | Z-01–Z-03 |
| `Z-09` | Ustawienia użytkownika i wielojęzyczność (i18n) | 2 (E2) | `frontend` | 2 | Z-01–Z-03 |
| `Z-10` | Panel organizatora: szkielet, guard roli, kontekst pielgrzymki | 3 (E3) | `frontend` | 3 | fazy 1–2 |
| `Z-11` | Tabela uczestników i edycja rekordu | 3 (E3) | `frontend` | 2 | fazy 1–2 |
| `Z-12` | Zarządzanie pielgrzymkami, grupami, użytkownikami, treściami i zgodami | 3 (E3) | `frontend, backend` | 9 | fazy 1–2 |
| `Z-13` | PWA: service worker, tryb offline, aktualizacje | 4 (E4) | `frontend, infrastruktura` | 5 | fazy 1–3 |
| `Z-14` | Wydajność i manifest: budżety, optymalizacja startu, pomiar | 4 (E4) | `frontend, infrastruktura` | 5 | fazy 1–3 |
| `Z-20` | Kalendarz (feed iCal) i powiadomienia push | 5 (E5) | `backend, frontend` | 3 | fazy 1–4 |
| `Z-16` | CI/CD, Docker Compose, Caddy i wdrożenie z rollbackiem | 6 (E7) | `infrastruktura` | 14 | fazy 1–5 |
| `Z-17` | Backup, odtworzenie, monitoring i dokumentacja operacyjna | 6 (E7) | `infrastruktura` | 4 | fazy 1–5 |
| `Z-15` | RODO w działaniu, bezpieczeństwo aplikacji i ochrona danych | 7 (E8) | `backend` | 14 | fazy 1–6 |
| `Z-18` | Testy: jednostkowe, integracyjne, reguły dostępu, E2E, dostępność | 8 (E6) | `jakosc` | 16 | fazy 1–7 |
| `Z-19` | Dokumentacja, onboarding i przewodniki użytkownika | 9 (E9) | `dokumentacja` | 10 | fazy 1–8 |

**Razem: 20 pakietów, 121 zadań szczegółowych.**

### 2.2 Epiki — szczegółowe specyfikacje

Wszystkie 9 epików istnieje. Każde zadanie z tabeli poniżej należy do jakiegoś pakietu
z § 2.1 — pokrycie jest sprawdzane automatycznie przy generowaniu issues.

| Epik | Plik | Zakres ID | Zadań | Faza |
| --- | --- | --- | --- | --- |
| **E1 — Fundament backendu** | [epiki/E1-fundament-backend.md](epiki/E1-fundament-backend.md) | `B-01`..`B-14` | 14 | 1 |
| **E2 — Frontend aplikacji pielgrzyma** | [epiki/E2-frontend-pielgrzym.md](epiki/E2-frontend-pielgrzym.md) | `F-01`..`F-22` | 22 | 2 |
| **E3 — Panel administratora** | [epiki/E3-panel-administratora.md](epiki/E3-panel-administratora.md) | `E3-01`..`E3-14` | 14 | 3 |
| **E4 — PWA i wydajność** | [epiki/E4-pwa-wydajnosc.md](epiki/E4-pwa-wydajnosc.md) | `P-01`..`P-10` | 10 | 4 |
| **E5 — Kalendarz, eksport i powiadomienia** | [epiki/E5-kalendarz-powiadomienia.md](epiki/E5-kalendarz-powiadomienia.md) | `C-01`..`C-03` | 3 | 5 |
| **E7 — DevOps i wdrożenie** | [epiki/E7-devops-wdrozenie.md](epiki/E7-devops-wdrozenie.md) | `D-01`..`D-18` | 18 | 6 |
| **E8 — Bezpieczeństwo i dane** | [epiki/E8-bezpieczenstwo-dane.md](epiki/E8-bezpieczenstwo-dane.md) | `R-01`..`R-14` | 14 | 7 |
| **E6 — Jakość i testy** | [epiki/E6-jakosc-testow.md](epiki/E6-jakosc-testow.md) | `T-01`..`T-16` | 16 | 8 |
| **E9 — Dokumentacja i onboarding** | [epiki/E9-dokumentacja-onboarding.md](epiki/E9-dokumentacja-onboarding.md) | `N-01`..`N-10` | 10 | 9 |

> **Uwaga o identyfikatorach.** Prefiksy zadań szczegółowych (`B-`, `F-`,
> `E3-`, `P-`, `C-`, `D-`, `R-`, `T-`, `N-`) służą
> do nawigacji w epikach i na listach kontrolnych. **Issues mają identyfikatory pakietów**
> (`Z-01`..`Z-20`). Pakiety mają prefiks `Z-`, żeby nie kolidowały z zadaniami szczegółowymi E4 (`P-01`..`P-10`).
> a `P-0N` wewnątrz epiku E4 to zadanie szczegółowe — rozróżnia je kontekst
> (nazwa pliku, numer issue, obecność w tabeli § 2.1).

### 2.3 Bramki: pakiety, od których zależy najwięcej innych

Pakiety z największą liczbą zależnych wyznaczają kolejność prac z § 8. Im więcej pakietów
na nich czeka, tym drożej kosztuje ich opóźnienie.

| ID | Pakiet | Zależnych pakietów | Kto zależy |
| --- | --- | --- | --- |
| `Z-01` | Backend PocketBase (obraz, kolekcje, reguły dostępu) | **19** | wszystkie pozostałe pakiety — dosłownie cały system |
| `Z-02` | Logowanie OTP (hook rejestracji, limity) | 17 | Z-03, Z-04–Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-03` | Zapis na pielgrzymkę (walidacje, rejestr RODO) | 16 | Z-04–Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-04` | Szkielet aplikacji pielgrzyma + biblioteki wspólne | 14 | Z-05–Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-05` | Warstwa danych offline i sesja | 13 | Z-06–Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-06` | Logowanie, zapis i konto pielgrzyma | 12 | Z-07–Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-07` | Treści pielgrzymki (plan, modlitwy, śpiewnik) | 11 | Z-08, Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-08` | Mapa, kontakt i dostępność WCAG | 10 | Z-09, Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-09` | Ustawienia i wielojęzyczność | 9 | Z-10–Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-10` | Panel organizatora: szkielet i guard roli | 8 | Z-11, Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-11` | Tabela uczestników | 7 | Z-12, Z-13–Z-14, Z-15–Z-20 |
| `Z-12` | Zarządzanie treściami i zgodami | 6 | Z-13, Z-14, Z-15–Z-20 |
| `Z-13` | PWA: offline i aktualizacje | 5 | Z-14, Z-15–Z-20 |
| `Z-14` | Wydajność i manifest | 4 | Z-15, Z-16, Z-18, Z-19 |
| `Z-20` | Kalendarz i powiadomienia push | 3 | Z-16, Z-18, Z-19 |
| `Z-16` | CI/CD, Docker, wdrożenie i rollback | 2 | Z-18, Z-19 |
| `Z-17` | Backup, monitoring, runbook | 2 | Z-18, Z-19 |
| `Z-15` | RODO i bezpieczeństwo aplikacji | 2 | Z-18, Z-19 |
| `Z-18` | Testy (wszystkie warstwy) | 1 | Z-19 |
| `Z-19` | Dokumentacja i onboarding | 0 | — (domyka projekt) |

**Jak to czytać:** pakiet zależy od wszystkich pakietów z faz wcześniejszych, więc liczba
zależnych wynika wprost z fazy. To celowe uproszczenie — szczegółowe zależności między
zadaniami (np. że `F-04` blokuje dwanaście innych) są w tabelach epików i **tam**
należy ich szukać, planując pracę wewnątrz pakietu.

### 2.4 Rozbieżności między dokumentami — stan rozstrzygnięć

Wszystkie epiki (E1–E9) są napisane i przechodzą `npm run backlog:validate` bez błędów
i ostrzeżeń. Poniżej rozbieżności wykryte w trakcie pisania backlogu **wraz z rozstrzygnięciem**.
Ten rejestr jest obowiązkowy: bez niego kolejna osoba „naprawi" numer, nie wiedząc, dlaczego
jest taki, jaki jest.

| # | Rozbieżność | Rozstrzygnięcie | Źródło rozstrzygnięcia |
| --- | --- | --- | --- |
| 1 | Zakres E1: `B-01`..`B-14` (backlog) vs `B-01`..`B-12` (`model-danych.md`) | **Wiążące `B-01`..`B-14`** — model danych opisuje 12 obszarów, backlog dzieli je na 14 zadań (obraz Docker i test migracji to osobne zadania) | `docs/backlog/epiki/E1-fundament-backend.md` |
| 2 | `T-18` (ADR-0006) vs `T-16` (plik E6) | **`T-01`..`T-16`** — ADR-0006 podawał zakres szacunkowy | `docs/adr/0006-strategia-testow.md` § 7 (orientacyjny), plik E6 |
| 3 | `D-20` (ADR-0009) vs `D-18` (plik E7) | **`D-01`..`D-18`** | `docs/adr/0009-cicd-github-actions.md` zaktualizowany do `D-01`..`D-18` |
| 4 | `R-12` (ADR-0010) vs `R-14` (plik E8) | **`R-01`..`R-14`** | plik E8; liczba zadań wzrosła wraz ze szczegółowością |
| 5 | Kolekcja `days` (E2) vs `plan_days` (`model-danych.md` § 3.7, E1/`B-04`) | **`plan_days`** — wiążący jest model danych; E2/`F-03` wymaga korekty stałej `COLLECTIONS` | `docs/architecture/model-danych.md` § 7 poz. 10 |
| 6 | Kolekcja `consents` (E2/`F-10`) vs pola `participants` (`model-danych.md` § 3.4) | **Zgody to POLA rekordu `participants`** — druga kolekcja oznaczałaby duplikację podstawy prawnej (ryzyko RODO) | `model-danych.md` § 7 poz. 9 |
| 7 | Pola `access_logs`: `user`+`created` (model) vs `actor`+`occurred_at` (E3-12) | **Wiążący model danych** (`user`, `created`, akcje `list_participants`/`view_participant`/`export_participants`/`delete_data`); E3-12 wymaga korekty | `model-danych.md` § 7 poz. 8 |
| 8 | Wartości `events.type`: angielskie (model, E1) vs polskie (E2/`F-03`) | **Angielskie w bazie**, polskie etykiety w `locales/pl.json` — kod po angielsku (AGENTS.md § 2.5), a zmiana treści UI nie może wymagać migracji | `model-danych.md` § 7 poz. 10, `ADR-0008` pkt 7 |
| 9 | Numeracja zadań backupu: `D-11`..`D-14` (ADR-0011) vs `D-15`..`D-17` (E7) | **Wiążący plik E7.** Każde wymaganie ma właściciela: `D-15` skrypt backupu, `D-16` szyfrowanie i retencja, `D-17` test odtworzenia + Dependabot/CodeQL/skan sekretów, `D-18` monitoring i przegląd wydań PocketBase | odwołania w `rodo.md`, `operacje.md` i ADR-0011 zaktualizowane |
| 10 | Identyfikatory spoza konwencji (`K1`, `S1`, `A-01`..`A-12`, `K-01`) w ADR-ach | **Nie istnieją w backlogu.** Mapowanie: `A-02`→`B-07`, `A-04`→`B-08`, `K-01`/`K1`→`B-01`, `S1`→`E1` jako całość | ADR-0011 i ADR-0002 zaktualizowane; skrypt kończy pracę błędem przy nieznanym ID |
| 11 | Relacja E6 ↔ E7 | **Cyklu nie ma:** `T-01` → `D-05` → `T-15` (`D-05` = budżety i job `lighthouse`) | pliki E6 i E7 |
| 12 | Organizator a pielgrzymki: „swoje" (`model-danych.md` § 3.1) vs reguła dająca `admin` dostęp do wszystkich | **Świadoma luka** — model nie ma relacji przypisania organizatora. Przy jednym organizatorze bez znaczenia, przy wielu wymaga nowego ADR-a | `model-danych.md` § 7 poz. 11 |
| 13 | Kanały z E5 (`C-01` feed iCal, `C-03` push) jako nowe cele przetwarzania | **Wymagają wpisu do rejestru RODO i — dla push — nowego ADR-0012 przed implementacją** | `docs/architecture/rodo.md`, E8/`R-01`, E5/`C-03` |

**Zasada na przyszłość:** rozbieżność rozstrzyga się **w jednym Pull Requeście**, aktualizując
wszystkie odwołania naraz. Zostawienie dwóch sprzecznych numerów w repo jest gorsze niż
jakikolwiek wybór — przy audycie nikt nie wie, które zadanie ma wykonać.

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

W backlogu są **dwie warstwy identyfikatorów** i trzeba je rozróżniać:

| Warstwa | Format | Gdzie żyje | Co identyfikuje |
| --- | --- | --- | --- |
| **Pakiet roboczy** | `Z-01` … `Z-20` | `docs/backlog/zadania/`, GitHub Issues | jedno zadanie do wykonania i zamknięcia |
| **Zadanie szczegółowe** | `B-`, `F-`, `E3-`, `P-`, `C-`, `D-`, `R-`, `T-`, `N-` | `docs/backlog/epiki/`, listy kontrolne pakietów | jedna pozycja do odhaczenia w ramach pakietu |

| Prefix | Epik | Znaczenie | Przykład |
| --- | --- | --- | --- |
| `B-` | E1 | Backend: kolekcje, migracje, hooki OTP, reguły dostępu | `B-06` — reguły dostępu i test negatywny; `B-11` — kolekcja `access_logs` |
| `F-` | E2 | Frontend aplikacji pielgrzyma | `F-01` — szkielet `apps/web`; `F-07` — ekran logowania OTP |
| `E3-` | E3 | Panel administratora | `E3-04` — tabela uczestników; `E3-13` — eksport CSV |
| `P-` | E4 | PWA i wydajność | `P-01` — migracja na `vite-plugin-pwa`; `P-08` — budżety i Lighthouse CI |
| `C-` | E5 | Kalendarz i powiadomienia | `C-01` — feed iCal; `C-03` — powiadomienia push |
| `D-` | E7 | DevOps: Docker, Caddy, CI, backup | `D-01` — docker compose; `D-04` — fallback SPA w Caddy |
| `R-` | E8 | Bezpieczeństwo i RODO | `R-08` — limity OTP; `R-10` — dostawca poczty (blokada produkcji) |
| `T-` | E6 | Jakość i testy | `T-02` — harness PocketBase; `T-06` — testy reguł dostępu |
| `N-` | E9 | Dokumentacja | `N-02` — onboarding juniora; `N-07` — przewodnik organizatora |

**Pakiety mają prefiks `Z-`, zadania szczegółowe — literowe.** `Z-01`..`Z-20` to pakiety
robocze, a `P-01`..`P-10` wewnątrz epiku E4 to zadania szczegółowe PWA. Rozróżnia je
kontekst: nazwa pliku (`zadania/P-NN.md` vs `epiki/E4-*.md`), numer issue
i obecność w tabeli § 2.1. W wątpliwościach pytaj o numer issue, nie o samo ID.

**Dlaczego panel administratora używa prefiksu `E3-`.** Litera `E` jest zajęta
przez oznaczenia epików, a „oczywiste” litery dla panelu (`A-`, `K-`) występują
w ADR-0003 i ADR-0011 w innym znaczeniu. `E3-` jest jednoznaczne w tytule issue,
w nazwie gałęzi i w wyszukiwaniu.

Zasady twarde:

- **ID zadania szczegółowego jest unikalne w całym backlogu** (nie tylko w epiku).
  Walidator przerywa pracę komunikatem `zduplikowane ID: ...`, jeśli to naruszysz.
- ID w tabeli `Podsumowanie zadań` i w nagłówku sekcji muszą być **identyczne**.
- Separator w nagłówku to **półpauza z odstępami**: `## F-04 — Tytuł`.
- Każde zadanie szczegółowe należy do **dokładnie jednego** pakietu. Pilnuje tego
  kontrola pokrycia w `sync-issues.mjs` (§ 6.1) — niezgodność zatrzymuje generowanie.

---

## 5. Etykiety GitHub

Etykiety tworzy **automatycznie skrypt** (`gh label create <nazwa> --color <kolor> --force`)
— nie zakładasz ich ręcznie. Kolory są zdefiniowane w tabeli `LABEL_COLORS`
w [scripts/sync-issues.mjs](../../scripts/sync-issues.mjs).

**Etykiety faz** (jedna na issue, wynika z epiku, do którego należy pakiet):

| Etykieta | Kolor | Faza |
| --- | --- | --- |
| `faza:1-fundament-backend` | `35444C` | E1 — fundament backendu |
| `faza:2-aplikacja-pielgrzyma` | `1f6feb` | E2 — aplikacja pielgrzyma |
| `faza:3-panel-organizatora` | `6f42c1` | E3 — panel organizatora |
| `faza:4-pwa-wydajnosc` | `0e8a16` | E4 — PWA i wydajność |
| `faza:5-kalendarz-powiadomienia` | `16a34a` | E5 — kalendarz i powiadomienia |
| `faza:6-testy` | `fbca04` | E6 — testy |
| `faza:7-devops` | `5319e7` | E7 — DevOps |
| `faza:8-rodo-bezpieczenstwo` | `d93f0b` | E8 — RODO i bezpieczeństwo |
| `faza:9-dokumentacja` | `0075ca` | E9 — dokumentacja |

**Etykiety warstwy** (jedna lub więcej na issue — **po tym poznasz, gdzie pracujesz**):

| Etykieta | Kolor | Warstwa | Co obejmuje |
| --- | --- | --- | --- |
| `warstwa:backend` | `1d76db` | Backend | PocketBase: kolekcje, migracje, hooki, reguły dostępu, walidacje serwerowe, wysyłka e-maili |
| `warstwa:frontend` | `0075ca` | Frontend | Vue 3 + Vuetify: aplikacja pielgrzyma (`apps/web`) i panel organizatora (`apps/admin`) |
| `warstwa:infrastruktura` | `5319e7` | Infrastruktura | Docker, Caddy, CI/CD, wdrożenie, backup, monitoring |
| `warstwa:jakosc` | `fbca04` | Jakość | Testy wszystkich warstw: jednostkowe, integracyjne, E2E, dostępność, wydajność |
| `warstwa:dokumentacja` | `0075ca` | Dokumentacja | README, przewodniki, opis architektury i API |

Pakiet może mieć **więcej niż jedną** etykietę warstwy. To nie błąd, tylko informacja:
`Z-06` (logowanie i zapis) wymaga pracy w Vue **i** w hookach PocketBase,
`Z-13` (PWA) to frontend plus konfiguracja infrastruktury, a `Z-20` (kalendarz)
dotyka obu stron. Przy wyborze zadania kieruj się swoimi kompetencjami — jeśli nie znasz
PocketBase, nie bierz pakietu z etykietą `warstwa:backend` jako pierwszego.

**Etykiety przekrojowe** (dokładane warunkowo, na podstawie treści pakietu):

| Etykieta | Kolor | Znaczenie | Warunek nadania |
| --- | --- | --- | --- |
| `bezpieczenstwo` | `b60205` | pakiet dotyka uwierzytelniania, tokenów, reguł dostępu albo utwardzenia aplikacji — **nie pomijaj testów negatywnych** | pole `**Bezpieczeństwo:**` w pliku pakietu |
| `rozmiar:L` | `f9d0c4` | pakiet zbiorczy — realizuj warstwami, nie jednym Pull Requestem | pole `**Rozmiar:**` w pliku pakietu |
| `wymaga-ADR` | `b4a7d6` | najpierw decyzja (ADR), potem kod | pole `**ADR:**` pakietu zawiera frazę „wymaga nowego ADR” |
| `blokuje-inne` | `e99695` | od tego pakietu zależy co najmniej 3 inne — bierz go pierwsze | liczba zależnych pakietów ≥ 3 (lista w § 2.3) |
| `dane-osobowe` | `d4c5f9` | pakiet dotyka RODO, danych osobowych lub danych o zdrowiu — wymaga szczególnej uwagi w review | treść pakietu zawiera `RODO`, `dane osobowe` albo `zdrowi` |
| `dobry-start` | `7057ff` | pakiet dla nowej osoby: szkielet, konfiguracja, scaffold | tytuł zawiera `szkielet`, `konfiguracj`, `obrazy Docker` albo `docker-compose` |

Uwagi:

- **Nie ma już etykiet `rozmiar:S` ani `rozmiar:M`** — wszystkie pakiety są
  zbiorcze i mają rozmiar `L`. Rozmiary pojedynczych zadań (S/M/L) są w epikach
  i służą do szacowania pracy **wewnątrz** pakietu.
- `wymaga-ADR` czyta **wyłącznie pole `**ADR:**`**. Wzmianka o potrzebnym ADR-ze
  w sekcji „Ryzyka / uwagi” **nie nada etykiety** — tak jest np. w `F-11` i `F-12`
  (eksport PDF wymaga nowej zależności, decyzja w Ryzykach). Przy planowaniu zakładaj,
  że takich decyzji jest więcej, niż widać po etykiecie.
- **Zmiana treści pakietu w repo nie zmienia istniejącego issue.** Skrypt pomija issue
  obecne w snapshocie. Żeby zaktualizować treść, użyj trybu `--relink` (§ 6.1) albo
  zaktualizuj issue ręcznie (⛔ operacja na GitHubie — wymaga zgody człowieka).
- Poza skryptem funkcjonuje etykieta `dlug-techniczny` — używana przy świadomym długu
  zapisywanym jako issue (AGENTS.md § 2.4); nie jest tworzona przez `sync-issues.mjs`.

---

## 6. Jak wygenerować issues

Polecenia (kolejność ma znaczenie):

```bash
# 0. Regeneracja pakietów z epików (po zmianie treści epiku).
node scripts/generate-tasks.mjs

# 1. Walidacja struktury backlogu — nic nie wysyła, sprawdza spójność.
npm run backlog:validate

# 2. Plan: pokazuje pakiety w kolejności topologicznej, nic nie wysyła.
node scripts/sync-issues.mjs --dry-run

# 3. Zapis do GitHuba: wymaga jawnej zmiany środowiska i zgody człowieka (AGENTS.md § 3).
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs

# 4. Wpisanie numerów issues w zależności istniejących issues.
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --relink

# 5. Jeden pakiet (przydatne, gdy trzeba szybko odblokować kogoś).
ALLOW_GH_WRITE=1 node scripts/sync-issues.mjs --only Z-04
`````

Windows/PowerShell: zmienną ustawiasz w tej samej linii, np.
`$env:ALLOW_GH_WRITE='1'; node scripts/sync-issues.mjs`.

### 6.1 Co dokładnie robi skrypt

| Mechanizm | Zachowanie |
| --- | --- |
| Tryb domyślny | `DRY = --dry-run LUB brak ALLOW_GH_WRITE=1`. Bez zmiennej środowiskowej skrypt **nie wykona ani jednego zapisu** — realizacja AGENTS.md § 3. Na końcu wypisuje `tryb: DRY-RUN — nic nie wysłano`. |
| Źródło danych | Czyta `docs/backlog/zadania/P-*.md` (20 pakietów). Epiki służą jako materiał źródłowy dla generatora pakietów. |
| Kontrola pokrycia | Sumuje pozycje list kontrolnych wszystkich pakietów i porównuje z liczbą sekcji `## <ID> —` we wszystkich epikach. **Niezgodność przerywa pracę** — to zabezpieczenie przed cichym zgubieniem zadania przy konsolidacji. |
| Walidacja przed zapisem | Sprawdza zduplikowane ID, istnienie każdego ID z „Zależy od” i znany numer fazy. Przy błędzie **nie tworzy niczego**, wypisuje `BŁĘDY W BACKLOGU:` i kończy pracę z kodem 1. |
| Kolejność | Pakiety sortowane topologicznie po zależnościach; cykl kończy pracę błędem `cykl zależności: ...`. |
| Idempotencja | `docs/backlog/.issues.json` pamięta numer i URL każdego issue. Pakiet obecny w snapshocie jest **pomijany** (`= Z-01  #8  (istnieje)`), więc wielokrotne uruchomienie nie tworzy duplikatów. |
| `--only <ID>` | Tworzy wyłącznie wskazany pakiet. Nieznane ID kończy pracę komunikatem `Nie znaleziono zadania <ID>`. |
| `--relink` | Przepisuje treści **istniejących** issues, wpisując w sekcje „Zależy od” i „Blokuje” rzeczywiste numery (`#8`, `#15`). Bez tego kroku zależności byłyby widoczne tylko jako identyfikatory. Uruchom po utworzeniu wszystkich issues. |
| Etykiety | Przed utworzeniem issue zakłada brakujące etykiety (`gh label create ... --force`) — patrz § 5. |
| Czego skrypt NIE robi | Nie edytuje plików epików ani pakietów, nie tworzy Pull Requestów, nie zamyka ani nie usuwa issues, nie zmienia etykiet istniejących issues. |

### 6.2 Dowód działania — przebieg z 2026-10-11

Poniżej rzeczywiste wyjście narzędzi w dniu, w którym powstał backlog. Warto je znać,
bo pokazuje, **jak wygląda poprawny przebieg** i gdzie leży granica walidacji.

**Walidacja struktury:**

```text
$ npm run backlog:validate
epików: 9
zadań: 121
błędów: 0
ostrzeżeń: 0

Struktura backlogu poprawna.
```

**Plan generowania (skrót wyjścia):**

```text
$ node scripts/sync-issues.mjs --dry-run
+ Z-01   [L] Backend PocketBase w Dockerze: obraz, migracje 14 kolekcji, reguły dos...
+ Z-02   [L] Logowanie OTP na e-mail: rejestracja konta, limity wysyłki, szablony ...
...
+ Z-20   [L] Kalendarz (feed iCal) i powiadomienia push o zmianie planu

pakietów roboczych: 20
zadań szczegółowych w pakietach: 121
utworzonych w tym przebiegu: 20
tryb: DRY-RUN — nic nie wysłano
```

**Granica walidacji — czego skrypt NIE wykryje.** Walidator sprawdza **strukturę**
(sekcje, kolumny, obecność pól, istnienie identyfikatorów w „Zależy od”), ale **nie
ocenia treści merytorycznej**. Zadanie może przejść walidację, a mimo to być niewykonalne
(np. brakuje mu kroków albo testy nie mają przypadku negatywnego). Dlatego każdy pakiet
przed wzięciem do pracy przeczytaj — walidator chroni przed błędem formalnym, nie przed
błędem myślenia.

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

Kolejność wynika z **9 faz** (§ 2.1). Pakiet z fazy N zależy od wszystkich pakietów
z faz wcześniejszych, więc fazy realizujesz po kolei, a **wewnątrz fazy** pakiety możesz
prowadzić równolegle. Każdy etap ma bramkę wejścia i bramkę wyjścia.

### Etap 0 — decyzje przed kodem (równolegle z fazą 1)

Pakiety z etykietą `wymaga-ADR` nie mogą się zacząć bez zatwierdzonego ADR-a.
Aktualnie dotyczy to zadań: `F-04` (kontrakt warstwy danych), `F-17` i `E3-10`
(dostawca kafelków mapy), `P-02` w epiku E4 (self-host fontów), `E3-13` (biblioteka XLSX —
do czasu ADR-a dostarczamy CSV), `C-03` (**ADR-0012 przed implementacją** — powiadomienia
push dodają kolekcję i nowy cel przetwarzania danych osobowych).

Nowe ADR-y dostają kolejne wolne numery od `0012`. *Równolegle:* można to prowadzić
razem z fazą 1 — decyzje nie zależą od kodu backendu.

### Faza 1 — backend (E1): `Z-01` → `Z-02` → `Z-03`

| Pakiet | Co daje | Bramka wyjścia |
| --- | --- | --- |
| `Z-01` | obraz PocketBase, 14 kolekcji, reguły dostępu | migracje przechodzą na czystej bazie; reguły mają **test negatywny** (A nie widzi B) |
| `Z-02` | OTP: rejestracja konta, limity, SMTP | logowanie end-to-end działa; 6. żądanie kodu daje 429 |
| `Z-03` | walidacje zapisu, rejestr RODO, seed, eksport | zapis przechodzi siedem reguł biznesowych; seed odtwarza środowisko |

**To najważniejsza faza projektu.** Błąd w regułach dostępu oznacza, że pielgrzym jednej
pielgrzymki widzi dane innej — dlatego `Z-01` nie może być zamknięty bez testu
negatywnego. Nie skracaj tej fazy.

*Równolegle:* nic z DevOps nie ruszy przed fazą 2, bo `D-01` (compose) wymaga
szkieletów obu aplikacji.

### Faza 2 — aplikacja pielgrzyma (E2): `Z-04` → `Z-05` → `Z-06` → `Z-07`, `Z-08`, `Z-09`

| Pakiet | Co daje | Bramka wyjścia |
| --- | --- | --- |
| `Z-04` | szkielet, router, motyw, trzy biblioteki wspólne | build w budżecie; `packages/shared` bez zależności od Vue |
| `Z-05` | cache offline, sesja, wybór pielgrzymki | stan „kod wysłany" przeżywa odświeżenie; kontekst pielgrzymki widoczny |
| `Z-06` | logowanie, zapis na pielgrzymkę, konto | pełna ścieżka użytkownika przechodzi na telefonie |
| `Z-07`–`Z-09` | treści, mapa, dostępność, ustawienia | każda trasa działa po odświeżeniu; brak importów z `legacy/**` |

Kolejność merytoryczna ekranów z planu migracji: **śpiewnik pierwszy** (najprostszy model
danych), potem plan, na końcu mapa i geolokalizacja.

### Faza 3 — panel organizatora (E3): `Z-10` → `Z-11` → `Z-12`

Panel wstaje po fazie 2, bo używa tych samych bibliotek wspólnych. `Z-11` (tabela
uczestników) jest sercem panelu — bez niej organizator nie ma po co wchodzić.
`Z-12` jest duży (9 zadań): prowadź go modułami (pielgrzymki → grupy → treści → zgody).

### Faza 4 — PWA i wydajność (E4): `Z-13`, `Z-14`

PWA ma sens dopiero, gdy ekrany istnieją i jest co cache'ować. Zamiana ręcznego service
workera na Workbox **usuwa** stary `public/sw.js` — dwa service workery na jednym
zakresie to konflikt.

### Faza 5 — kalendarz i powiadomienia (E5): `Z-20`

⚠️ `C-03` **nie zaczyna się przed zatwierdzeniem ADR-0012**. `C-01` i `C-02`
(feed iCal i pojedyncze wydarzenie) mogą powstać wcześniej.

### Faza 6 — DevOps i wdrożenie (E7): `Z-16`, `Z-17`

Dopiero teraz ma sens stawianie `docker compose` na produkcję — jest co wdrażać.
⛔ Część `Z-16` dotyczy workflowów na GitHubie i **wymaga zgody człowieka**
(AGENTS.md § 3): zadania opisują gotowe polecenia, nie do samodzielnego uruchomienia.

### Faza 7 — RODO i bezpieczeństwo (E8): `Z-15`

Utwardzenie aplikacji po tym, jak funkcje działają. ⚠️ `R-10` (dostawca poczty zgodny
z RODO) jest **blokadą uruchomienia produkcji** — bez podpisanej umowy powierzenia
produkcja nie startuje, niezależnie od stanu kodu.

### Faza 8 — testy (E6): `Z-18`

Testy celowo na końcu: testują cały system, więc muszą mieć co testować. Wyjątki, które
powstają **wcześniej** (bo są potrzebne do bramek faz 1–2): `T-01` (Vitest),
`T-02` (harness PocketBase), `T-06` (testy reguł dostępu), `T-08` (przepływ OTP).
Traktuj je jako część bramek tych faz, a nie pracy z fazy 8.

### Faza 9 — dokumentacja (E9): `Z-19`

Dokumentacja opisuje stan, który testy potwierdziły — dlatego na końcu. Wyjątki:
`N-01` (README startowe) i `N-09` (przewodnik dla agentów) powinny powstać
**wcześniej**, bo z nich korzystają wykonawcy poprzednich faz.

### Podsumowanie

```text
Faza 1  Z-01 → Z-02 → Z-03           backend (najważniejsza, nie skracaj)
Faza 2  Z-04 → Z-05 → Z-06 → Z-07…Z-09   aplikacja pielgrzyma
Faza 3  Z-10 → Z-11 → Z-12           panel organizatora
Faza 4  Z-13, Z-14                   PWA i wydajność
Faza 5  Z-20                         kalendarz i push (C-03 wymaga ADR-0012)
Faza 6  Z-16, Z-17                   DevOps i wdrożenie (wymaga zgody człowieka)
Faza 7  Z-15                         RODO i bezpieczeństwo (R-10 blokuje produkcję)
Faza 8  Z-18                         testy
Faza 9  Z-19                         dokumentacja
```

**Razem: 20 pakietów w 9 fazach.** Osiągnięcie końca fazy 4 daje działającą aplikację
pielgrzyma z panelem organizatora — to pierwszy moment, w którym system ma sens dla
użytkownika.

## 9. Czego NIE ma w backlogu (świadomie)

Te rzeczy **nie mają zadań** i nie należy ich „dorabiać” po cichu w trakcie prac.
Każda ma zapisany warunek powrotu do tematu — wtedy powstaje nowe zadanie i, jeśli
zmienia kontrakty, nowy ADR.
**Uwaga:** powiadomienia push **nie** należą do tej listy — są zadaniem `C-03` w E5,
ale wymagają zatwierdzonego ADR-a (`0012`) i wpisu w rejestrze RODO (§ 2.3 pkt 8).

| Poza backlogiem | Dlaczego świadomie | Kiedy wracamy do tematu |
| --- | --- | --- |
| **Osobna kolekcja `consents`** | Świadomie odrzucona: zgody są **polami rekordu `participants`** (`consent_processing`, `consent_health`, `consent_image` + wersja treści, czas, skrót IP) — jedno źródło prawdy to `model-danych.md` § 3.4, potwierdza to [E8/R-01](epiki/E8-bezpieczenstwo-dane.md) w kroku 6 | gdy pojawi się wymóg niezależnego cyklu życia zgody (np. zgody ważne między pielgrzymkami, z pełną historią) — wymaga nowego ADR-a |
| **Zewnętrzna analityka i telemetria** | AGENTS.md § 5 zakazuje wywołań do zewnętrznych API bez zgody użytkownika; pomiar wydajności (`Z-10`) zostaje lokalnie | gdy powstanie własny, zgodny z RODO kanał pomiaru i zapadnie decyzja człowieka (nowy ADR) |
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
| [CONTRIBUTING.md](../../CONTRIBUTING.md) | To samo dla ludzi: git flow, uruchomienie, rozwiązywanie problemów |
| [docs/adr/README.md](../adr/README.md) | Wszystkie decyzje architektoniczne i zasady ich dodawania |
| [docs/architecture/README.md](../architecture/README.md) | Jak system jest zbudowany i dlaczego |
| [docs/architecture/model-danych.md](../architecture/model-danych.md) | Kolekcje, pola, relacje, reguły dostępu |
| [docs/architecture/rodo.md](../architecture/rodo.md) | Rejestr czynności przetwarzania i analiza ryzyka |
| [docs/architecture/operacje.md](../architecture/operacje.md) | Wdrożenie, backup, rollback, monitoring |
| [docs/migracja/README.md](../migracja/README.md) | Plan przejścia z prototypu `legacy/` do `apps/web` |
| [docs/recon/](../recon/) | Analizy wejściowe: audyt prototypu, design, wybór frameworka i backendu |
| [scripts/generate-tasks.mjs](../../scripts/generate-tasks.mjs) | Generuje pakiety z epików |
| [scripts/validate-backlog.mjs](../../scripts/validate-backlog.mjs) | Sprawdza strukturę backlogu |
| [scripts/sync-issues.mjs](../../scripts/sync-issues.mjs) | Tworzy i aktualizuje issues |