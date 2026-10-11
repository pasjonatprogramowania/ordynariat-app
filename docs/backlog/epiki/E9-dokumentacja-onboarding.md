# E9 — Dokumentacja i onboarding

- **Cel epiku:** po zakończeniu przebudowy każda osoba znajduje w repozytorium jedną aktualną instrukcję dla swojego zadania — nowy deweloper uruchamia projekt w 5 minut, junior wie, jak prowadzić pracę i gdzie co wstawić, agent AI nie wymyśla nazw kolekcji, osoba utrzymująca system ma runbook, a organizator pielgrzymki — przewodnik bez żargonu; kluczowe fragmenty dokumentacji są generowane z kodu albo testowane, więc nie rozjeżdżają się z rzeczywistością.
- **Wartość dla użytkownika:** organizator przed wyjazdem samodzielnie przechodzi przez panel i wie, co zrobić, gdy pielgrzym nie może się zalogować; pielgrzym nie trafia na ekran, którego nikt nie opisał; nowa osoba w projekcie nie blokuje pracy pytań „a jak to uruchomić".
- **Zależne epiki:** nie dostarcza kodu produkcyjnego — dokumentuje stan po E1–E8. Wymaga E1 (B-03 — model danych, z którego generowany jest ERD), E2, E3 (E3-13, E3-14 — ekrany opisane w przewodniku organizatora), E6 (T-09 — kontrakt wykonywalnych przykładów API) i E7 (D-01 — działający stack, D-08 — wdrożenie i wydania).
- **Definicja ukończenia epiku (DoD):**
  - [ ] Osoba, która nigdy nie widziała repozytorium, uruchamia stack **w 5 minut** na czystym klonie wyłącznie poleceniami z `README.md` (dowód: nagranie lub zrzuty ekranu z pomiarem czasu).
  - [ ] Diagramy architektury i ERD są w formacie Mermaid, generowane albo weryfikowane skryptem, a CI blokuje rozjazd dokumentu i kodu (N-03, N-04).
  - [ ] Każdy przykład `curl` w dokumentacji API jest wykonywany w CI przeciwko harnessowi z E6 — dokumentacja, której nie da się uruchomić, nie przechodzi (N-05).
  - [ ] Każdy link i każda komenda w dokumentacji przechodzi kontrolę skryptem (`check-docs-links.mjs`, `check-docs-commands.mjs`) — brak martwych odwołań.
  - [ ] Przewodnik organizatora nie zawiera żargonu technicznego ani danych osobowych i przechodzi kontrolę języka (N-07).

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| N-01 | README dewelopera: uruchomienie w 5 minut | D-01 | M | `README.md`, `scripts/check-docs-commands.mjs` |
| N-02 | Onboarding juniora: pierwsze dwa tygodnie i procedury w `CONTRIBUTING.md` | N-01 | L | `CONTRIBUTING.md`, `docs/architecture/README.md` |
| N-03 | Architektura systemu z diagramami (C4-ish, Mermaid) | N-01 | L | `docs/architecture/README.md`, `scripts/check-diagrams.mjs` |
| N-04 | Model danych: ERD generowany z migracji | N-03, B-03 | L | `docs/architecture/model-danych.md`, `scripts/gen-erd.mjs` |
| N-05 | Dokumentacja API: endpointy, payloady, curl, błędy, paginacja | N-04, T-09 | L | `docs/architecture/api.md`, `scripts/extract-api-examples.mjs` |
| N-06 | Runbook operacyjny: audyt i domknięcie `operacje.md` | N-01, D-01 | M | `docs/architecture/operacje.md`, `scripts/check-runbook.mjs` |
| N-07 | Przewodnik organizatora pielgrzymki (język nietechniczny) | N-01, E3-13, E3-14 | L | `docs/przewodnik-organizatora.md`, `scripts/check-plain-polish.mjs` |
| N-08 | Indeks ADR i lista tematów wymagających nowych ADR-ów | — | M | `docs/adr/README.md`, `scripts/check-adr-index.mjs` |
| N-09 | Przewodnik dla agentów AI po `AGENTS.md` | N-02 | M | `docs/agents-przewodnik.md`, `scripts/check-agents-docs.mjs` |
| N-10 | Konwencja changeloga i release notes | N-08, D-08 | M | `CHANGELOG.md`, `scripts/changelog.mjs` |

---

## N-01 — README dewelopera: uruchomienie w 5 minut

**Cel:** nowa osoba (albo agent AI) uruchamia cały system na czystym klonie wyłącznie poleceniami z `README.md`, rozumie, co powinna zobaczyć po każdym kroku, i wie, co zrobić, gdy port jest zajęty albo kontener nie wstaje.

**Kontekst:** `README.md` § 4 opisuje szybki start, ale jest oznaczony jako „docelowo — po zakończeniu etapu 1" i odsyła do etapu przebudowy; `package.json` ma już skrypty `docker:up`, `pb:migrate`, `pb:seed`, a AGENTS.md § 11 podaje porty lokalne (5173, 5174, 8090, 8080) i zasadę „zajęty port → sprawdź `docker compose ps` i `netstat`, nie zmieniaj konfiguracji". Audyt frontendu (poz. 23) pokazuje realny problem: `.env.development` prototypu jest ignorowany przez git, więc „nowy dev nie wie, że trzeba uruchomić `mock-server.mjs`" — w nowym repo nie może być analogicznej luki. Instrukcja, której nikt nie wykonał od początku do końca, jest hipotezą, nie dokumentacją.

**Zależy od:** D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `README.md` | § 4 „Szybki start" — sekwencja wykonalna od zera, z oczekiwanym wynikiem każdego kroku, tabela rozwiązywania problemów, sekcja „co dalej" |
| zmień | `README.md` § 5 | aktualizacja tabeli etapów (zgodnie ze stanem po E1–E8) |
| utwórz | `scripts/check-docs-commands.mjs` | kontrola, że komendy z dokumentacji istnieją w `package.json` |
| utwórz | `scripts/check-docs-links.mjs` | kontrola, że każdy link względny w dokumentacji wskazuje istniejący plik |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/check-docs-links.mjs && node scripts/check-docs-commands.mjs` |
| zmień | `.env.example` | komentarz na górze: „skopiuj do `.env`; nie commituj wypełnionego pliku" |

**Jak to zrobić (kroki):**
1. Sprawdź wymagania wstępne i podaj **wersje minimalne**: Node.js ≥ 22 (`.nvmrc` = 22), npm ≥ 10, Docker Desktop ≥ 4.30 z `docker compose`, Git. Dopisz, jak sprawdzić wersje jedną komendą (`node -v; npm -v; docker compose version`) i co zrobić, gdy któraś jest za stara.
2. Sekwencja startu (każdy krok z oczekiwanym wynikiem): (1) `git clone` + `cd` (uwaga: ścieżka może zawierać spacje — zawsze w cudzysłowach, AGENTS.md § 11); (2) `npm install` → „dodano N paczek, 0 podatności krytycznych"; (3) `cp .env.example .env` → uzupełnij `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`, `SMTP_*` (albo zostaw puste i pracuj bez wysyłki, o czym trzeba napisać wprost, bo bez SMTP nie da się zalogować); (4) `npm run docker:up` → cztery kontenery w stanie `running (healthy)`; (5) `npm run pb:migrate` → liczba wykonanych migracji; (6) `npm run pb:seed` → liczba utworzonych rekordów; (7) otwórz adresy: web `http://localhost:8080`, panel `http://localhost:8080/admin/`, API `http://localhost:8090/api/health` (oczekiwane `{"code":200,"message":"API is healthy."}`).
3. Dodaj sekcję „Praca nad jedną aplikacją" (bez Dockera): `npm run dev` (5173), `npm run dev:admin` (5174), `npm run test`, `npm run lint`, `npm run typecheck` — z informacją, że testy jednostkowe nie wymagają Dockera, a integracyjne tak (T-02).
4. Tabela rozwiązywania problemów (minimum 8 wierszy, każdy sprawdzony): port zajęty → `docker compose ps` i `netstat -ano | findstr :5173` (Windows), nie zmieniaj portu w konfiguracji; biała strona po `docker compose up` → brak `VITE_PB_URL` w buildzie (zmienne `VITE_*` są wstrzykiwane w czasie budowy — przebuduj obraz); kod OTP odrzucany → brak `TZ=UTC`; brak e-maila z kodem → SMTP nieskonfigurowane albo spam (sprawdź `email_messages`); 404 po odświeżeniu głębokiego adresu → fallback Caddy (D-04); puste `/admin/` → zły `base` w Vite; wolumen `pb_data` pusty po restarcie → brak nazwanego wolumenu, nigdy `down -v`; stara wersja w przeglądarce → wyrejestruj service workera (procedura w N-02).
5. Sekcja „Co dalej" z trzema linkami dobranymi do roli: nowy deweloper → `CONTRIBUTING.md` i N-02; agent AI → `AGENTS.md` i N-09; osoba utrzymująca → `docs/architecture/operacje.md` (N-06).
6. `check-docs-links.mjs`: skan wszystkich plików `.md` w repozytorium, wyciągnięcie linków względnych (`[tekst](ścieżka)`), sprawdzenie istnienia celu (z obsługą kotwic `#sekcja` przez porównanie ze slugiem nagłówków). Kod 1 przy martwym linku; lista wyjątków (`legacy/**`, `docs/recon/**` — materiał historyczny) w stałej na górze skryptu, z komentarzem dlaczego.
7. `check-docs-commands.mjs`: wyciągnij z dokumentacji wszystkie wystąpienia `npm run <skrypt>` i sprawdź, że skrypt istnieje w odpowiednim `package.json` (root albo workspace wskazany przez `-w`); to samo dla `node scripts/<plik>.mjs`. Kod 1 przy nieistniejącej komendzie. Dzięki temu „dopisanie komendy, której nie ma" jest wykrywane w CI, a nie przez nową osobę.
8. Zmierz czas: wykonaj pełną sekwencję na czystym klonie (albo w kontenerze z czystym środowiskiem), zmierz stoperem i zapisz wynik w README („~X minut na typowym laptopie"). Jeśli przekracza 5 minut, skróć sekwencję (np. usuń kroki opcjonalne do sekcji „opcjonalne"), a nie próg.

**Kontrakt / interfejsy:**
- Konwencja README: każdy blok poleceń ma poprzedzający komentarz „co robi" i następujący „co powinieneś zobaczyć" — bez tego krok jest niekompletny.
- `node scripts/check-docs-links.mjs` → kod 0/1; `node scripts/check-docs-commands.mjs` → kod 0/1; oba wypisują `<plik>:<linia>: <problem>`.
- Stała `HISTORICAL_PATHS = ['legacy/', 'docs/recon/', 'docs/superpowers/']` — jedyne miejsce wyłączające kontrolę linków; rozszerzenie wymaga uzasadnienia w PR.

**Testy (obowiązkowe):**
- `tests/unit/docs/check-docs-links.spec.ts` (skrypt jako funkcja, fixture'y): (a) link do nieistniejącego pliku → kod 1 z numerem linii; (b) link z kotwicą do istniejącego nagłówka → kod 0; (c) kotwica do nieistniejącej sekcji → kod 1; (d) plik w `legacy/` z martwym linkiem → kod 0 (wyjątek działa).
- `tests/unit/docs/check-docs-commands.spec.ts`: (a) `npm run nie-ma-takiego` → kod 1; (b) `npm run test` → kod 0; (c) `node scripts/nie-ma.mjs` → kod 1.
- Test negatywny procesu: dodanie do README komendy, której nie ma w `package.json`, powoduje czerwony build CI (dowód: wklejony przebieg).
- Komenda: `node scripts/check-docs-links.mjs`, `node scripts/check-docs-commands.mjs`.

**Kryteria akceptacji:**
- [ ] Pełna sekwencja z README działa na czystym klonie i kończy się działającym stackiem (dowód: zrzuty ekranu po każdym kroku).
- [ ] Każdy krok ma podany oczekiwany wynik, a tabela problemów ma co najmniej 8 sprawdzonych przypadków.
- [ ] Zmierzony czas do działającego stacka ≤ 5 minut (dowód: pomiar wklejony w PR).
- [ ] Kontrola linków i komend działa w CI i failuje przy martwym odwołaniu.
- [ ] README nie zawiera nieaktualnych stwierdzeń o „etapie przebudowy" dla funkcji, które już istnieją.

**Dowód wykonania (wymagany w PR):**
- Zrzuty ekranu: (1) wynik `npm run docker:up` z czterema kontenerami `healthy`, (2) `http://localhost:8080` z działającą aplikacją, (3) wynik `npm run pb:seed`.
- `node scripts/check-docs-links.mjs` i `node scripts/check-docs-commands.mjs` → oba wyniki.
- Wklejony pomiar czasu (np. „4 min 20 s od `git clone` do działającego UI, laptop z Docker Desktop").

**ADR:** ADR-0001 (workspaces i skrypty), ADR-0009 (compose jako jedyny sposób uruchomienia), ADR-0011 pkt 1 (przypięta wersja PocketBase w `.env`), AGENTS.md § 11 (porty i ścieżki ze spacjami).
**Ryzyka / uwagi:** README opisuje stan, który szybko się zmienia — kontrola komend i linków w CI jest jedynym zabezpieczeniem przed „dokumentacją z zeszłego roku". Nie kopiuj do README treści z ADR-ów i `operacje.md` — linkuj. Uruchomienie bez SMTP nie pozwala się zalogować: napisz to wprost w kroku 3, żeby nowa osoba nie szukała błędu w kodzie.

---

## N-02 — Onboarding juniora: pierwsze dwa tygodnie i procedury w `CONTRIBUTING.md`

**Cel:** junior (albo agent AI pracujący pierwszy raz w tym repozytorium) wie, od czego zacząć, jak wybrać zadanie, jak wygląda cykl pracy od gałęzi do PR-a, jak uruchomić testy i gdzie szukać procedur, których nie ma w żadnym innym dokumencie — a lista tych procedur jest zamknięta i zweryfikowana.

**Kontekst:** `CONTRIBUTING.md` istnieje (637 linii) i opisuje zasady dla ludzi, a `AGENTS.md` — dla agentów AI; brakuje natomiast ścieżki „pierwsze dwa tygodnie" i czterech procedur, na które powołują się inne epiki: E4 (P-01) wymaga „instrukcji dla deweloperów" o wyczyszczeniu starego service workera, E4 (P-02) — procedury dodania nowej ikony do podzbioru Material Symbols, E4 (P-08) — szablonu wiersza z wynikiem wydajności w opisie PR, a E6 (T-13) — dodania nowego klucza tłumaczenia. Wszystkie te odwołania wskazują na N-02 (`E4-pwa-wydajnosc.md`, P-01 „Ryzyka", P-02 „Ryzyka"). Bez tego zadania wiedza o projekcie żyje w rozmowach, a nie w repozytorium.

**Zależy od:** N-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `CONTRIBUTING.md` | sekcja „Pierwsze dwa tygodnie" + sekcja „Procedury krok po kroku" (sześć procedur) |
| utwórz | `docs/architecture/README.md` (sekcja) | spis dokumentów z podziałem na odbiorcę: deweloper / utrzymujący / organizator / agent AI |
| utwórz | `scripts/check-contributing.mjs` | kontrola, że każda procedura ma numer, cel, kroki i dowód |
| zmień | `CONTRIBUTING.md` | link do N-09 (praca z agentem AI) i N-07 (przewodnik organizatora) |

**Jak to zrobić (kroki):**
1. Sekcja „Pierwsze dwa tygodnie" — plan dnia po dniu: dzień 1: `npm install`, `npm run docker:up`, `npm run test` (dowód: stack działa, testy przechodzą); dzień 2: przeczytaj ADR-0001…0011 i `docs/architecture/model-danych.md` § 3–4 (dowód: wypisz trzy rzeczy, które Cię zaskoczyły); dzień 3: weź zadanie z etykietą `dobry-start` (dla juniora: T-01, T-13, N-01) i przejdź cały cykl na małej zmianie; dni 4–5: pierwsze zadanie z backlogu z pełnym dowodem wykonania; tydzień 2: zadanie dotykające dwóch obszarów (np. front + test) i przegląd cudzego PR-a. Każdy etap ma kryterium „umiem to zrobić sam".
2. Cykl pracy krok po kroku (bez odsyłania do ogólników): `git switch -c feat/<opis> master` → zmiana + test, który **najpierw failuje** → `npm run lint && npm run typecheck && npm run test` → commit w Conventional Commits → PR z szablonu → zielone checki → review → merge (squash) → usunięcie gałęzi. Zaznacz wprost: **push i PR tworzy człowiek** (AGENTS.md § 3) — agent przygotowuje gałąź i gotowe polecenie `gh pr create`.
3. Procedura 1 — „Service worker serwuje starą wersję": DevTools → Application → Service Workers → Unregister; potem Application → Storage → Clear site data; twarde odświeżenie (Ctrl+Shift+R); jeśli problem wraca, sprawdź, czy stary SW nie został zarejestrowany na tym samym `scope` (dwa SW = konflikt, E4 P-01). Dopisz, że problem dotyczy wyłącznie buildów (dev nie rejestruje SW).
4. Procedura 2 — „Dodanie ikony": dodaj ligaturę do listy w `apps/web/src/assets/fonts/` (podzbiór Material Symbols), zaktualizuj podzbiór, dodaj wpis do testu porównującego użyte ligatury z zawartością podzbioru, sprawdź rozmiar pliku (`< 400 kB`), wklej wynik buildu. Bez tego użytkownik offline zobaczy tekst ligatury („menu") zamiast ikony (E4 P-02).
5. Procedura 3 — „Nowa kolekcja w bazie": migracja (`apps/api/migrations/`) → reguły dostępu (`B-06`) → wiersz w `docs/architecture/reguly-dostepu.md` (R-11) → test negatywny „A nie widzi B" (T-06/R-11) → wpis w `rodo.md`, jeśli kolekcja zawiera dane osobowe (R-01) → aktualizacja ERD (N-04). Pięć kroków, każdy z linkiem do pliku.
6. Procedura 4 — „Nowy klucz tłumaczenia": dodaj klucz do `apps/web/src/locales/pl.json` (i do pozostałych locale, jeśli istnieją), użyj go w komponencie przez `t('...')`, uruchom test brakujących i nieużywanych kluczy (T-13), nie wpisuj tekstu w komponencie (ADR-0008). Dopisz zasadę nazewnictwa kluczy (`<obszar>.<element>.<wariant>`, np. `registration.consent.health`).
7. Procedura 5 — „Uruchomienie testów integracyjnych lokalnie": `npm run test:integration` (wymaga Dockera), co zrobić, gdy kontener nie wstaje, jak zachować kontener do diagnostyki (T-02), ile trwa przebieg i dlaczego nie używamy `sleep`.
8. Procedura 6 — „Zgłoszenie problemu, którego nie naprawiam": zgłoś issue (szablon z `.github/ISSUE_TEMPLATE/`), nie zostawiaj komentarza odroczenia bez numeru issue — dozwolona jest wyłącznie forma `// ponytail: <co odroczone> — <dlaczego> — issue #123` (AGENTS.md § 2.4), zaznacz w opisie PR, czego zmiana **nie** obejmuje.
9. `check-contributing.mjs`: każda procedura w sekcji „Procedury krok po kroku" musi mieć numer, cel w jednym zdaniu, numerowane kroki i wskazany dowód wykonania; skrypt failuje, gdy procedura ma mniej niż 3 kroki albo brak odwołania do pliku. Efekt: procedura „na pół linijki" nie przechodzi.

**Kontrakt / interfejsy:**
- Konwencja procedury w `CONTRIBUTING.md`: `### Procedura <N> — <nazwa w języku zrozumiałym dla nietechnicznego odbiorcy>`, potem `**Cel:**`, kroki numerowane, `**Dowód:**` (co wkleić do PR).
- `node scripts/check-contributing.mjs` → kod 0/1 z listą procedur i braków.
- Zasada wiążąca: każda procedura, do której odwołuje się inne zadanie w backlogu, ma dokładnie jedno miejsce w `CONTRIBUTING.md` (bez duplikatów w README i w dokumentacji architektury).

**Testy (obowiązkowe):**
- `tests/unit/docs/check-contributing.spec.ts` (fixture'y): (a) procedura bez kroków → kod 1; (b) procedura z dwoma krokami → kod 1; (c) procedura bez dowodu → kod 1; (d) kompletna procedura → kod 0.
- Test spójności: każdy identyfikator procedury wspomniany w epikach E2/E3/E4/E6 (np. „(N-02)") ma odpowiednik w `CONTRIBUTING.md` — lista odwołań pobierana z plików epików (skrypt).
- Test negatywny (wykonalność): wybierz jedną procedurę (service worker) i wykonaj ją na czystym profilu przeglądarki — dowód, że kroki są kompletne; jeśli któryś krok pominąłeś, dopisz go, a nie skracaj procedury.
- Test negatywny: procedura z jednym krokiem albo bez wskazanego dowodu jest odrzucana przez skrypt (kod 1) — opis „na pół linijki” nie przechodzi.
- Komenda: `node scripts/check-contributing.mjs`, `npm run test:unit -- check-contributing`.

**Kryteria akceptacji:**
- [ ] Sekcja „Pierwsze dwa tygodnie" istnieje i każdy etap ma kryterium „umiem to zrobić sam".
- [ ] Sześć procedur z kroków 3–8 jest opisane z celem, krokami i dowodem.
- [ ] Procedura service workera została wykonana i potwierdzona zrzutem ekranu.
- [ ] Cykl pracy wskazuje wprost, że push i utworzenie PR-a wykonuje człowiek.
- [ ] Skrypt kontrolny przechodzi i failuje na niekompletnej procedurze (dowód: czerwony przebieg).

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-contributing.mjs` → wynik z listą sześciu procedur.
- Zrzut ekranu z DevTools po wykonaniu procedury service workera (Application → Service Workers: brak rejestracji).
- Wklejony fragment `CONTRIBUTING.md` z planem „pierwsze dwa tygodnie".
- Wklejony czerwony przebieg skryptu po celowym usunięciu kroków z jednej procedury.

**ADR:** ADR-0006 pkt 1–5 (TDD, zakaz `sleep`, testy integracyjne), ADR-0008 (teksty wyłącznie z locale), ADR-0005 pkt 5 (aktualizacja aplikacji i service worker — E4 P-01), AGENTS.md § 3 (zgoda człowieka na operacje w GitHubie), § 4 (gałęzie i commity), § 2.4 (zakaz komentarza odroczenia bez numeru issue).
**Ryzyka / uwagi:** `CONTRIBUTING.md` jest dokumentem dla ludzi i musi pozostać czytelny — nie zamieniaj go w drugi `AGENTS.md`; zasady wspólne linkujemy, nie kopiujemy. Procedury się starzeją: każda ma wskazany plik i test, który ją weryfikuje, więc zmiana kodu bez zmiany procedury jest widoczna w przeglądzie. Nie wpisuj do procedur nazwisk ani adresów e-mail (dane osobowe w repo).

---

## N-03 — Architektura systemu z diagramami (C4-ish, Mermaid)

**Cel:** `docs/architecture/README.md` zawiera aktualny opis systemu na trzech poziomach (kontekst, kontenery, komponenty API) w postaci diagramów Mermaid, a każdy diagram ma wskazane źródło prawdy i datę weryfikacji — żeby nowa osoba zrozumiała system bez czytania kodu, a dokument nie opisywał architektury, której nie ma.

**Kontekst:** `docs/architecture/README.md` istnieje (12,8 kB) i opisuje warstwy, ale nie ma ani jednego diagramu, a AGENTS.md § 10.3 zakazuje opisywania stanu, który nie istnieje, bez oznaczenia `[PLANOWANE]` i linku do issue. ADR-0001 (podział monorepo), ADR-0002 (PocketBase jako backend i baza), ADR-0007 (dwa frontendy i Caddy) i ADR-0009 (compose i wdrożenie) opisują decyzje, ale nie ich wzajemne relacje w jednym obrazie — a to właśnie relacje są źródłem błędów (np. dwa frontendy pod jednym Caddy z różnymi `base`, jeden wolumen `pb_data`, jedna kolejka e-maili).

**Zależy od:** N-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `docs/architecture/README.md` | trzy diagramy Mermaid + tabela „komponent → odpowiedzialność → pliki → ADR" |
| utwórz | `scripts/check-diagrams.mjs` | walidacja bloków Mermaid i nazw kolekcji użytych na diagramach |
| zmień | `README.md` | link do dokumentacji architektury z opisem „zacznij tutaj, jeśli jesteś nowy" |
| zmień | `docs/architecture/README.md` | sekcja „Przepływy" z dwoma diagramami sekwencji: logowanie OTP i zapis offline |

**Jak to zrobić (kroki):**
1. Poziom 1 (kontekst): system w środku, otoczony aktorami i systemami zewnętrznymi — pielgrzym, organizator, administrator techniczny, administrator danych (Ordynariat), dostawca poczty (R-10), dostawca kafelków mapy (F-17), magazyn backupów (D-12). Zaznacz strzałkami kierunek przepływu danych osobowych — to od razu pokazuje odbiorców z rejestru RODO (R-01) i ułatwia przegląd.
2. Poziom 2 (kontenery): `caddy`, `web` (nginx + statyki), `admin` (nginx + statyki), `api` (PocketBase), wolumen `pb_data`, wolumen backupów, harness testowy. Dla każdego: technologia, port wewnętrzny, kto się z nim łączy i przez co (Caddy jako jedyne wejście).
3. Poziom 3 (komponenty API): kolekcje (nazwy **dokładnie** z `model-danych.md` § 3), hooki (`apps/api/hooks/`), cron (retencja R-03, czyszczenie OTP), kolejka e-maili, ustawienia i limiter (B-08/R-08). Wskaż, które elementy są kodem naszym, a które wbudowane w PocketBase (to najczęstsze źródło nieporozumień).
4. Diagram sekwencji 1 — logowanie OTP: użytkownik → web → Caddy → API (`request-otp`) → hook rejestracji (B-07) → zapis kodu w `_otps` → wysyłka asynchroniczna → użytkownik wpisuje kod → `auth-with-otp` → token. Zaznacz miejsca, w których występują limity (B-08, R-08) i gdzie **nie** wolno logować kodu (R-05).
5. Diagram sekwencji 2 — zapis offline: formularz → IndexedDB (szkic) → kolejka (P-04) → zdarzenie `online` → `POST` z kluczem idempotencji → serwer (hook) → potwierdzenie albo konflikt. Ten diagram jest jednocześnie specyfikacją dla T-11.
6. Każdy diagram opatrz nagłówkiem: `<!-- zweryfikowano: <data> · <commit> · źródło: <plik/migracja> -->` oraz zdaniem „Źródło prawdy: …". Diagram bez wskazanego źródła jest opinią, nie dokumentacją.
7. `check-diagrams.mjs`: (a) każdy blok `` ```mermaid `` zaczyna się od wspieranego słowa kluczowego (`graph`, `flowchart`, `sequenceDiagram`, `erDiagram`, `C4Context`); (b) każda nazwa kolekcji użyta w diagramach istnieje w `model-danych.md` § 3 (lista wyciągana z tabel kolekcji); (c) każdy diagram ma komentarz `zweryfikowano:` z datą; (d) data weryfikacji starsza niż 180 dni generuje ostrzeżenie (nie błąd) i wpis w logu CI. Bez nowej zależności — walidacja tekstowa, nie renderowanie (AGENTS.md § 7).
8. Oznacz elementy jeszcze nieistniejące jako `[PLANOWANE]` z linkiem do zadania (np. powiadomienia push z C-03 wymagają ADR-0012) — AGENTS.md § 10.3 wprost tego wymaga.

**Kontrakt / interfejsy:**
- Konwencja identyfikatorów na diagramach: `web`, `admin`, `api`, `caddy`, `pb_data`, `backup` — te same nazwy co usługi w `docker-compose.yml` (D-01), żeby diagram dało się czytać razem z compose.
- `node scripts/check-diagrams.mjs` → kod 1 przy nieznanej kolekcji lub braku znacznika weryfikacji; ostrzeżenie przy nieaktualnej dacie.
- Tabela „komponent → odpowiedzialność → pliki → ADR" jest jedynym miejscem, w którym łączymy komponent z decyzją; nie duplikuj tej tabeli w README.

**Testy (obowiązkowe):**
- `tests/unit/docs/check-diagrams.spec.ts` (fixture'y): (a) diagram z kolekcją `uczestnicy` (nazwa polska) → kod 1, bo model używa `participants`; (b) diagram bez komentarza weryfikacji → kod 1; (c) blok `` ```mermaid `` z nieznanym słowem kluczowym → kod 1; (d) poprawny zestaw diagramów → kod 0.
- Test kompletności: dokument zawiera trzy poziomy + dwa diagramy sekwencji (asercja na liczbę bloków i nagłówki sekcji).
- Test negatywny: usunięcie znacznika `zweryfikowano:` z jednego diagramu powoduje czerwony build.
- Komenda: `node scripts/check-diagrams.mjs`.

**Kryteria akceptacji:**
- [ ] Trzy poziomy opisu (kontekst, kontenery, komponenty) i dwa diagramy sekwencji są w `docs/architecture/README.md`.
- [ ] Każda nazwa kolekcji na diagramie jest zgodna z `model-danych.md` (dowód: wynik skryptu).
- [ ] Każdy diagram ma wskazane źródło prawdy i datę weryfikacji.
- [ ] Elementy nieistniejące są oznaczone `[PLANOWANE]` z linkiem do zadania.
- [ ] Diagram kontenerów używa tych samych nazw usług co compose.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-diagrams.mjs` → wynik z liczbą diagramów i kolekcji.
- Zrzut ekranu wyrenderowanego diagramu (podgląd Mermaid w GitHub) — potwierdzenie, że składnia się renderuje.
- Wklejona tabela „komponent → odpowiedzialność → pliki → ADR".

**ADR:** ADR-0001 (podział monorepo), ADR-0002 (PocketBase i wolumen), ADR-0007 (dwa frontendy, Caddy), ADR-0009 (compose i wdrożenie), ADR-0005 (PWA i kolejka offline), AGENTS.md § 10.3 (oznaczanie stanu nieistniejącego).
**Ryzyka / uwagi:** Diagramy starzeją się szybciej niż tekst — dlatego znacznik weryfikacji i skrypt są obowiązkowe, a CI ostrzega po 180 dniach. Nie rysuj architektury „docelowej" bez oznaczenia: to najczęstszy sposób wprowadzenia nowej osoby w błąd. Renderowanie Mermaid w GitHub bywa wrażliwe na znaki w etykietach (nawiasy, cudzysłowy) — trzymaj etykiety krótkie i sprawdź podgląd przed commitem.

## N-04 — Model danych: ERD generowany z migracji

**Cel:** `docs/architecture/model-danych.md` zawiera diagram ERD w formacie Mermaid (kolekcje, pola, relacje, kardynalności) **generowany z migracji** skryptem, a CI wykrywa rozjazd między dokumentem a kodem — dzięki temu opis modelu nie może być nieaktualny.

**Kontekst:** `docs/architecture/model-danych.md` (379 linii) jest źródłem prawdy dla modelu (§ 3 opisuje 13 kolekcji, § 5 ma **ASCII-owy** diagram relacji, § 4 — reguły dostępu), ale nic nie pilnuje, żeby ten opis zgadzał się z migracjami. Już dziś widać rozjazdy, które trzeba rozstrzygnąć przy generowaniu: § 3.12 definiuje `access_logs` jako (`user`, `pilgrimage`, `action`, `record_count`, `created`), a E3-12 opisuje pola `actor`, `occurred_at`, `ip_hash`, `user_agent`; § 7 poz. 1 zostawia otwarte pytanie o kształt `lines` w pieśniach. Ręcznie utrzymywany ERD przy 13 kolekcjach i kilkunastu polach każda rozjedzie się w ciągu miesiąca — dlatego dokument ma być **generowany**.

**Zależy od:** N-03, B-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `scripts/gen-erd.mjs` | generator ERD (Mermaid) z migracji albo z żywego schematu |
| zmień | `docs/architecture/model-danych.md` | § 5: ERD Mermaid zamiast diagramu ASCII + nagłówek „wygenerowano, nie edytuj ręcznie" |
| utwórz | `tests/unit/docs/gen-erd.spec.ts` | testy generatora na fixture'ach migracji |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/gen-erd.mjs --check` |
| utwórz | `docs/architecture/model-danych.md` (sekcja) | tabela „pole → dane osobowe tak/nie → retencja" (wejście dla R-01) |

**Jak to zrobić (kroki):**
1. Wybierz źródło generowania i zapisz wybór w dokumencie: **wariant A** — parsowanie plików `apps/api/migrations/*.js` (API kolekcji PocketBase: `new Collection({...})`, `fields`, `type`, `relation`); **wariant B** — pobranie schematu z żywego PocketBase w harnessie (T-02) przez `GET /api/collections` z kontem superusera. Rekomendacja: wariant B jako źródło prawdy (to dokładnie to, co widzi baza), a wariant A jako szybki podgląd lokalny; jeśli wybierzesz A, musisz pokryć testami wszystkie typy pól i relacje multi.
2. Generator wypisuje blok Mermaid `erDiagram` z kolekcjami, polami, typami i relacjami (`||--o{`, `}o--||`) oraz osobną tabelę pól z informacją „dane osobowe: tak/nie" i „retencja" (na podstawie znaczników w migracjach albo jawnej mapy w `scripts/gen-erd.data.mjs`, jeśli migracje nie niosą takiej informacji).
3. Wstaw wynik do `model-danych.md` § 5 między znaczniki `<!-- ERD:START -->` i `<!-- ERD:END -->` — reszta dokumentu (opis kolekcji, reguły) pozostaje ręczna. Nagłówek bloku: `<!-- WYGENEROWANO z migracji <commit> <data> — nie edytuj ręcznie; uruchom: node scripts/gen-erd.mjs -->`.
4. `--check` w CI: wygenerowanie do pamięci + porównanie z blokiem w dokumencie; różnica = kod 1 z komunikatem „model danych i ERD się rozjechały; uruchom `node scripts/gen-erd.mjs`". Dodaj ten krok do joba lint/test (nie do joba wymagającego Dockera, jeśli używasz wariantu A).
5. Rozstrzygnij rozjazdy **na podstawie migracji**, a nie dokumentu: (a) kształt `access_logs` — sprawdź migrację i wpisz wynik do § 3.12 oraz zgłoś rozbieżność z E3-12 do leada (nie zmieniaj modelu po cichu — `model-danych.md` zmienia się tylko decyzją, AGENTS.md § 10.1); (b) kształt `lines` w `songs` — potwierdź wybór JSON i wpisz datę decyzji; (c) pola zgód (`consent_*`) — dopisz do tabeli `participants`, jeśli migracja je zawiera (R-02).
6. Kolekcje systemowe PocketBase (`_otps`, `_superusers`) zaznacz na ERD jako systemowe — to wyjaśnia, gdzie naprawdę leży kod OTP (`model-danych.md` § 3.13.1).
7. Tabela „pole → dane osobowe → retencja" jest **wejściem** dla R-01 (rejestr RODO) i dla R-03 (retencja): bez niej nie da się wykazać, że każde pole z danymi osobowymi ma okres retencji. Utrzymuj ją w tym samym dokumencie, generowaną razem z ERD.
8. Testy generatora: fixture'y migracji z polami wszystkich typów (text, number, bool, date, email, url, select, json, file, relation jedno- i wielokrotna, editor), sprawdzenie kardynalności relacji i tego, że pole relacji wskazuje istniejącą kolekcję.

**Kontrakt / interfejsy:**
- `node scripts/gen-erd.mjs` → aktualizuje blok ERD; `--check` → kod 1 przy różnicy; `--stdout` → wypisuje wynik bez zapisu (dla testów).
- `interface ErdModel { collections: { name: string; system: boolean; fields: { name: string; type: string; required: boolean; relationTo?: string; multi?: boolean; personalData: boolean; retention: string | null }[] }[] }`
- Znaczniki `<!-- ERD:START -->`/`<!-- ERD:END -->` są jedynym miejscem generowanym w dokumencie — reszta pliku nie może być nadpisywana przez skrypt.
- Zasada wiążąca: nowa kolekcja albo nowe pole w migracji bez aktualizacji ERD (poprzez uruchomienie generatora) blokuje merge.

**Testy (obowiązkowe):**
- `tests/unit/docs/gen-erd.spec.ts`: (a) fixture z relacją wielokrotną daje `}o--o{`; (b) pole `email` jest oznaczone jako dane osobowe; (c) kolekcja systemowa jest oznaczona jako systemowa; (d) pole relacji wskazujące nieistniejącą kolekcję → kod 1; (e) deterministyczność: dwa uruchomienia dają identyczny wynik (kolejność pól i kolekcji posortowana).
- Test dokumentu: `node scripts/gen-erd.mjs --check` zwraca 0; po ręcznej zmianie jednego pola w bloku ERD zwraca 1.
- Test negatywny (dowód bramki): dodanie pola do migracji bez uruchomienia generatora powoduje czerwony build CI.
- Komenda: `node scripts/gen-erd.mjs --check`, `npm run test:unit -- gen-erd`.

**Kryteria akceptacji:**
- [ ] ERD w `model-danych.md` jest generowany skryptem i zawiera wszystkie kolekcje z migracji.
- [ ] CI wykrywa rozjazd dokumentu i kodu (dowód: czerwony przebieg po celowej zmianie).
- [ ] Tabela „pole → dane osobowe → retencja" obejmuje wszystkie pola z § 3 i jest używana przez R-01.
- [ ] Kolekcje systemowe są oznaczone jako systemowe.
- [ ] Rozjazd `access_logs` (model vs E3-12) został rozstrzygnięty na podstawie migracji i zgłoszony.

**Dowód wykonania (wymagany w PR):**
- `node scripts/gen-erd.mjs --check` → wynik 0.
- Zrzut ekranu wyrenderowanego ERD (podgląd Mermaid) z widocznymi relacjami `participants` → `pilgrimages` i `groups`.
- Wklejony fragment wygenerowanego bloku z nagłówkiem „WYGENEROWANO z migracji".
- Wklejona tabela „pole → dane osobowe → retencja" (co najmniej 20 wierszy).

**ADR:** `model-danych.md` § 1 (schema wyłącznie migracjami — dokument musi to odzwierciedlać), ADR-0002 pkt 3, AGENTS.md § 10.3 (nie opisujemy stanu nieistniejącego), ADR-0010 pkt 11 (aktualizacja rejestru RODO razem z modelem).
**Ryzyka / uwagi:** Parsowanie kodu migracji jest kruche (to JavaScript, nie deklaracja) — jeśli wariant A zacznie generować błędy, przełącz się na wariant B (schemat z żywego PocketBase) i zapisz to w dokumencie; nie „łataj" dokumentu ręcznie, bo wróci rozjazd. Generator nie może nadpisywać opisów kolekcji — wyłącznie blok między znacznikami. Rozjazd `access_logs` jest realny: rozstrzygnięcie należy do właściciela modelu (lead), a nie do autora generatora; w razie wątpliwości zatrzymaj się i zapytaj (AGENTS.md § 13 pkt 5).

---

## N-05 — Dokumentacja API: endpointy, payloady, curl, błędy, paginacja

**Cel:** `docs/architecture/api.md` opisuje wszystkie endpointy używane przez aplikacje (wbudowane PocketBase i nasze hooki) wraz z payloadami, kodami błędów i konwencjami paginacji oraz filtrowania, a **każdy przykład `curl` jest wykonywany w CI** przeciwko prawdziwemu PocketBase — dokumentacja nie może się rozjechać z API.

**Kontekst:** model danych opisuje kolekcje, ale nie kontrakt HTTP; E6 (T-09) porównuje kształty odpowiedzi z mockami MSW, jednak nie istnieje miejsce, w którym deweloper (albo agent AI) sprawdzi, jaki jest dokładny format odpowiedzi, jak działa filtr i ile wynosi limit `perPage`. Prototyp komunikował kontrakt przez `.env.example` i mock (`audyt poz. 23: „nowy dev nie wie, że trzeba uruchomić `mock-server.mjs`"), co jest dokładnie tym problemem. F-04 (klient) i R-11 (reguły) potrzebują wspólnego opisu filtrów, żeby nie wymyślać ich dwa razy.

**Zależy od:** N-04, T-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/architecture/api.md` | konwencje, tabela endpointów, przykłady `curl`, kody błędów, cheatsheet filtrów |
| utwórz | `scripts/extract-api-examples.mjs` | wyciąga przykłady z dokumentu i zapisuje je jako skrypt wykonywalny |
| utwórz | `tests/integration/docs/api-examples.spec.ts` | wykonuje przykłady przeciwko harnessowi (T-02) i porównuje statusy |
| zmień | `docs/architecture/model-danych.md` | link do `api.md` przy każdej kolekcji (bez duplikowania opisów) |
| zmień | `packages/api-client/README.md` | link do dokumentacji API i zasada „żadnych `fetch` poza klientem" |

**Jak to zrobić (kroki):**
1. Opisz konwencje PocketBase raz, na początku dokumentu: paginacja (`page`, `perPage` — limit serwera i nasz limit aplikacyjny, `skipTotal` przy dużych zbiorach), sortowanie (`sort=-created`), filtrowanie (`filter` z operatorami `=`, `!=`, `~`, `?=` i przykładami z naszych kolekcji), rozwijanie relacji (`expand` — pamiętaj, że respektuje reguły widoku, R-11), wybór pól (`fields`), nagłówki (`Authorization: Bearer <token>`), limity (`429` + `Retry-After` z R-08).
2. Tabela endpointów: dla każdej kolekcji wymień pięć operacji (`list`, `view`, `create`, `update`, `delete`) z regułą dostępu w skrócie („własny rekord", „admin"), a osobno endpointy specjalne: `POST /api/collections/users/request-otp`, `POST /api/collections/users/auth-with-otp`, `POST /api/collections/users/auth-refresh`, `GET /api/health`, `POST /api/backups` (tylko superuser, przez tunel SSH — D-04), endpointy plików (`/api/files/...` z miniaturami `?thumb=`).
3. Dla każdego endpointu specjalnego podaj: wejście (payload z typami), wyjście (przykładowa odpowiedź z **fikcyjnymi** danymi w domenie `example.com` — AGENTS.md § 5), możliwe kody błędów i zachowanie brzegowe (np. `request-otp`: identyczna odpowiedź dla istniejącego i nieistniejącego adresu — R-09; `auth-with-otp`: limit 5 prób/180 s — R-08).
4. Zbierz kody błędów w jednej tabeli: `400` (walidacja, z kodem błędu `consent_required`/`consent_version_mismatch` z R-02), `401` (brak/wygasły token), `403` (reguła dostępu), `404` (rekord nie istnieje albo reguła go ukrywa — wyjaśnij tę różnicę, bo jest źródłem nieporozumień), `429` (limity), `500` (błąd serwera; co robić: sprawdź logi, zgłoś issue). Format odpowiedzi błędu wskaż dokładnie taki, jaki zwraca PocketBase, i pokaż, jak mapuje go `packages/api-client` na typ `Result` (F-04).
5. Przykłady `curl`: minimum 15, każdy kompletny (adres, nagłówki, ciało) i każdy z komentarzem, czego się spodziewać. Wklejaj **wyłącznie** dane fikcyjne; nigdy nie wklejaj prawdziwego tokenu — używaj `$TOKEN` i wyjaśnij, skąd go wziąć (`request-otp` + `auth-with-otp` na koncie testowym).
6. `extract-api-examples.mjs`: wyciąga z dokumentu bloki `` ```bash `` oznaczone komentarzem `# api-example: <nazwa>` i generuje plik `tests/integration/docs/generated-examples.json` (`{ name, method, path, headers, body, expectedStatus }`). Dzięki temu dokument i test korzystają z tego samego źródła — nie ma dwóch kopii przykładów.
7. `api-examples.spec.ts`: dla każdego wygenerowanego przykładu wykonaj żądanie przez harness (T-02) i porównaj status oraz klucze odpowiedzi z deklarowanymi; przykład z błędnym statusem = czerwony build. Dodatkowo: każda kolekcja z migracji musi mieć co najmniej jeden przykład w dokumencie (asercja po nazwach).
8. Sekcja „Czego nie robimy w API": brak własnych endpointów CRUD (używamy wbudowanych), brak endpointu sprawdzającego istnienie konta (R-09), brak endpointów hasłowych (ADR-0003 pkt 7), brak wysyłania tokenu w parametrze zapytania (R-05), brak `fetch` poza `packages/api-client` (AGENTS.md § 6).
9. Zadbaj o przykłady dla operacji panelu, które są najbardziej ryzykowne: lista uczestników z filtrem po pielgrzymce (`filter=pilgrimage="<id>"`) i eksport (`E3-13`) — z komentarzem, że reguła dostępu jest po stronie serwera i klient jej nie zastąpi.

**Kontrakt / interfejsy:**
- Konwencja znacznika przykładu: `# api-example: <nazwa>` bezpośrednio przed blokiem `bash`; brak znacznika = przykład nie jest wykonywany (i to jest widoczne w CI jako „0 przykładów").
- `interface ApiExample { name: string; method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; headers: Record<string, string>; body: unknown | null; expectedStatus: number }`
- `interface ApiError { status: number; message: string; data: Record<string, unknown> }` — dokładny kształt z PocketBase, używany przez klienta.
- Zasada wiążąca: dokumentacja API jest **jedynym** miejscem z przykładami `curl`; w innych dokumentach linkujemy do niej.

**Testy (obowiązkowe):**
- `tests/integration/docs/api-examples.spec.ts`: (a) wszystkie przykłady wykonują się i zwracają zadeklarowany status; (b) każda kolekcja z migracji ma co najmniej jeden przykład; (c) przykład z błędnym statusem (celowo zmieniony w fixture) failuje; (d) przykład `request-otp` działa dla istniejącego i nieistniejącego adresu z identyczną odpowiedzią (spójność z R-09).
- `tests/unit/docs/extract-api-examples.spec.ts`: (a) blok bez znacznika nie trafia do wyniku; (b) znacznik z nieznaną metodą → kod 1; (c) deterministyczna kolejność wyników.
- Test negatywny: zmiana kodu odpowiedzi w API bez aktualizacji dokumentu powoduje czerwony test (dowód: wklejony przebieg).
- Komenda: `npm run test:integration -- api-examples`, `node scripts/extract-api-examples.mjs`.

**Kryteria akceptacji:**
- [ ] Konwencje paginacji, sortowania, filtrowania i `expand` są opisane z przykładami dla naszych kolekcji.
- [ ] Wszystkie endpointy specjalne (OTP, health, backup, pliki) mają opis wejścia, wyjścia i kodów błędów.
- [ ] Każdy przykład `curl` jest wykonywany w CI i przechodzi (dowód: wynik testu).
- [ ] Tabela kodów błędów wyjaśnia różnicę między `404` (brak rekordu) a `404` (ukryty przez regułę).
- [ ] W dokumentacji nie ma prawdziwych tokenów ani danych osobowych (wyłącznie `example.com`).

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- api-examples` → wklejony wynik z liczbą wykonanych przykładów.
- Wklejone dwa przykłady `curl` (jeden GET listy, jeden POST `request-otp`) wraz z odpowiedziami.
- Wklejona tabela kodów błędów.

**ADR:** ADR-0002 (PocketBase i jego API), ADR-0011 pkt 8 (healthcheck i zachowanie `request-otp`), ADR-0006 pkt 3 (kontrakt klient ↔ API testowany przez MSW i integrację), ADR-0003 pkt 6–7 (brak enumeracji, brak endpointów hasłowych), AGENTS.md § 5 (dane fikcyjne w dokumentacji).
**Ryzyka / uwagi:** Dokumentacja API starzeje się najszybciej — dlatego przykłady są wykonywane, a nie tylko opisane; nowy endpoint bez przykładu jest niewidoczny dla testu (dodaj kontrolę kompletności). Nie opisuj wewnętrznych endpointów PocketBase, których nie używamy (`/api/logs`, `/api/settings`) — dokument ma być instrukcją, nie kopią dokumentacji frameworku. Uwaga na sekrety: `$TOKEN` w przykładzie jest zmienną, nie wartością — nawet token testowy w repo jest błędem (R-14).

---

## N-06 — Runbook operacyjny: audyt i domknięcie `operacje.md`

**Cel:** `docs/architecture/operacje.md` jest kompletnym runbookiem: każda procedura da się wykonać bez pytania kogokolwiek, każda ma wskazany dowód wykonania i datę ostatniej weryfikacji, a luki (kontakt, dostęp awaryjny, scenariusze awarii, kalendarz przeglądów) są domknięte.

**Kontekst:** `operacje.md` (252 linie) pokrywa wdrożenie, backup, odtwarzanie, monitoring, migracje, częste problemy, dostęp awaryjny, rotację sekretów i eskalację — ale brakuje w nim: daty weryfikacji przy procedurach, scenariuszy awarii wykraczających poza „backup i restore" (utrata serwera, wygaśnięcie domeny, brak miejsca, nieudana aktualizacja PocketBase, uszkodzony backup), kalendarza przeglądów i developera „pierwszych 10 minut po awarii w trakcie pielgrzymki". Część procedur opisuje komendy odwołujące się do skryptów, które powstaną w E7 (D-08, D-11, D-13) — to zadanie je spina w całość i weryfikuje, że opis i skrypty się zgadzają.

**Zależy od:** N-01, D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `docs/architecture/operacje.md` | nagłówki procedur z datą weryfikacji, nowe sekcje: scenariusze awarii, kalendarz przeglądów, pierwsze 10 minut |
| utwórz | `scripts/check-runbook.mjs` | kontrola kompletności i świeżości procedur |
| zmień | `docs/architecture/operacje.md` | § 5: tabela alertów z **nazwanym** odbiorcą i czasem reakcji (spójna z D-15) |
| zmień | `README.md` | link „jestem na dyżurze / coś padło" prowadzący wprost do runbooka |

**Jak to zrobić (kroki):**
1. Audyt kompletności: tabela „procedura → istnieje? → gdzie → zweryfikowana kiedy → dowód". Wypisz wszystkie procedury z `operacje.md` i oceń każdą trzema pytaniami: czy da się ją wykonać bez wiedzy ukrytej, czy ma podany oczekiwany wynik, czy wskazuje, co zrobić, gdy się nie powiedzie.
2. Dopisz brakujące scenariusze awarii (każdy z kroków i komend): (a) **serwer nie odpowiada w trakcie pielgrzymki** — pierwsze 10 minut: sprawdź uptime, `docker compose ps`, zasoby (`df -h`, `free -m`), logi Caddy, restart kontenera, komunikacja do organizatora; (b) **brak miejsca na dysku** — co usunąć bezpiecznie (rotacja logów Dockera, stare backupy), czego **nie** usuwać (`pb_data`, ostatni backup); (c) **domena wygasła albo DNS się zepsuł** — gdzie sprawdzić, kto przedłuża, jak działać awaryjnie (adres IP + tymczasowy certyfikat); (d) **nieudana aktualizacja PocketBase** — objawy (migracja nie przechodzi, kontener w pętli restartów), rollback obrazu (D-09), kiedy odtworzyć backup; (e) **backup uszkodzony** — jak to wykryć (rozmiar, test rozpakowania, `sqlite3 PRAGMA integrity_check`), co zrobić, gdy ostatnia dobra kopia jest starsza niż doba; (f) **wyciek sekretu** — skrót procedury z R-14 i link do rejestru incydentów R-13.
3. Przepisz § 5 (monitoring) tak, żeby każdy alert miał: próg → narzędzie → **odbiorcę (rolę i kanał)** → czas reakcji → procedurę. Zasada z `operacje.md` („alert bez odbiorcy jest bezużyteczny") musi być widoczna w tabeli, nie w przypisie. Spójność z D-15: te same progi w skryptach monitorujących i w dokumencie.
4. Kalendarz przeglądów: tabela (co, jak często, kto, gdzie zapisujemy wynik): test odtworzenia backupu — kwartalnie (D-13, rejestr w § 4.4); przegląd reguł dostępu — przy każdym wydaniu i przed sezonem (R-11); rotacja sekretów — wg inwentarza (R-14); przegląd wydań PocketBase — miesięcznie (D-16); ćwiczenie procedury incydentów — rocznie (R-13); kontrola dostępu do serwera (klucze SSH, konta) — półrocznie.
5. Dodaj nagłówek każdej procedurze: `> Zweryfikowano: <data> · <commit> · <kto>`. Procedura bez daty jest nieufna — to jedyny sposób odróżnienia runbooka żywego od archiwalnego.
6. `check-runbook.mjs`: (a) każda sekcja `##` w `operacje.md` ma znacznik `Zweryfikowano:` (poza sekcjami czysto opisowymi, wymienionymi w stałej wyjątków); (b) każdy blok `` ```bash `` zawiera wyłącznie komendy z listy dozwolonych plików/skryptów (albo jest oznaczony jako `[do uruchomienia przez człowieka]`); (c) każdy alert w § 5 ma wypełnioną kolumnę odbiorcy (brak `—`); (d) znacznik starszy niż 12 miesięcy → ostrzeżenie w CI; (e) każdy skrypt, do którego odwołuje się runbook, istnieje w `infra/scripts/` albo jest jawnie oznaczony jako `[PLANOWANE]` z linkiem do zadania.
7. Weryfikacja wykonaniem: dla trzech procedur, które można wykonać lokalnie (backup ręczny, smoke test, odtworzenie na kopii), wykonaj je i wklej wyniki — to dowód, że opis jest aktualny. Procedur produkcyjnych nie wykonuj bez zgody człowieka (AGENTS.md § 3 dotyczy operacji na GitHubie, ale zasada ostrożności wobec produkcji jest tu analogiczna).
8. Uzupełnij § 10 (kontakt i eskalacja) o role i kanały: kto odbiera alert, kto decyduje o rollbacku, kto kontaktuje administratora danych, jak wygląda eskalacja w nocy i w weekend. Bez nazwisk — role plus miejsce przechowywania listy kontaktów (R-14).

**Kontrakt / interfejsy:**
- `node scripts/check-runbook.mjs` → kod 0/1 + ostrzeżenia; wypisuje `<sekcja>: brak znacznika weryfikacji` / `<sekcja>: alert bez odbiorcy` / `<plik>: znacznik starszy niż 12 miesięcy`.
- Konwencja: `> Zweryfikowano: 2026-11-02 · abc1234 · <rola>` bezpośrednio pod nagłówkiem procedury.
- Konwencja komend: każdy blok `bash` poprzedzony zdaniem, co robi, i po nim — co powinno się stać; komendy niezniszczalne (bez `rm -rf` bez potwierdzenia i bez jawnej ścieżki) są oznaczone jako `[wymaga potwierdzenia]`.
- Zasada wiążąca: runbook nie opisuje procedury, której nikt nie wykonał ani razu — nowa procedura wchodzi z dowodem wykonania na środowisku lokalnym albo stagingowym.

**Testy (obowiązkowe):**
- `tests/unit/docs/check-runbook.spec.ts` (fixture'y): (a) sekcja bez znacznika weryfikacji → kod 1; (b) alert bez odbiorcy → kod 1; (c) odwołanie do nieistniejącego skryptu bez znacznika `[PLANOWANE]` → kod 1; (d) znacznik starszy niż 12 miesięcy → ostrzeżenie, kod 0; (e) kompletny runbook → kod 0.
- Test spójności: progi alertów w `operacje.md` § 5 są identyczne z wartościami w skryptach monitorujących (jeśli D-15 używa innego pliku — porównanie z tym plikiem).
- Test wykonania: uruchomienie procedury „backup ręczny" i „smoke test" kończy się oczekiwanym wynikiem opisanym w runbooku (dowód: wklejone wyniki).
- Test negatywny: sekcja bez znacznika weryfikacji, alert bez odbiorcy oraz odwołanie do nieistniejącego skryptu (bez oznaczenia `[PLANOWANE]`) są odrzucane przez skrypt (kod 1).
- Komenda: `node scripts/check-runbook.mjs`, `npm run test:unit -- check-runbook`.

**Kryteria akceptacji:**
- [ ] Wszystkie procedury mają znacznik weryfikacji z datą i wynikiem dowodu.
- [ ] Sześć scenariuszy awarii z kroku 2 jest opisanych z komendami i kryterium sukcesu.
- [ ] Tabela alertów ma wypełnioną kolumnę odbiorcy i czasu reakcji.
- [ ] Kalendarz przeglądów obejmuje test odtworzenia, przegląd reguł, rotację sekretów, wydania PocketBase, ćwiczenie incydentów i kontrolę dostępu.
- [ ] Sekcja „pierwsze 10 minut po awarii w trakcie pielgrzymki" istnieje i mieści się na jednym ekranie.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-runbook.mjs` → wynik z liczbą procedur i ostrzeżeń.
- Wklejone wyniki wykonania dwóch procedur lokalnych (backup ręczny, smoke test).
- Zrzut ekranu tabeli alertów z nazwanymi odbiorcami.
- Wklejony fragment sekcji „pierwsze 10 minut".

**ADR:** ADR-0009 pkt 3 i 10 (wdrożenie, backup, rollback), ADR-0010 pkt 7 (backup i test odtworzenia), ADR-0011 pkt 3 i 8 (backup bez komendy CLI, healthcheck), ADR-0011 pkt 7 (dostęp do panelu przez tunel SSH).
**Ryzyka / uwagi:** Runbook jest dokumentem, od którego zależy reakcja w sytuacji stresowej — zbyt długi jest bezużyteczny; trzymaj „pierwsze 10 minut" na jednym ekranie, a szczegóły w sekcjach. Nie wpisuj do runbooka danych wrażliwych (adresów, numerów, nazwisk) — wskaż role i miejsce przechowywania kontaktów. Procedury produkcyjne wykonuj wyłącznie za zgodą człowieka; to zadanie weryfikuje je na kopii lokalnej/stagingowej.

## N-07 — Przewodnik organizatora pielgrzymki (język nietechniczny)

**Cel:** organizator pielgrzymki — osoba bez wiedzy technicznej — prowadzi zapisy, listę uczestników, eksport i obsługę zgód wyłącznie na podstawie jednego dokumentu w prostym języku polskim, ze zrzutami ekranu i jasnym opisem „co zrobić, gdy…"; dokument nie zawiera żargonu ani danych osobowych.

**Kontekst:** AGENTS.md § 1 opisuje odbiorcę systemu: „osoby nietechniczne, 30–70 lat, na telefonie", a E3 (panel) dostarcza ekrany, których organizator ma używać: przełącznik pielgrzymki (E3-03), tabela uczestników (E3-04), eksport CSV (E3-13), obsługa zgód i wniosków o usunięcie danych (E3-14). E3 wprost odsyła do tego zadania: „zmiana adresu e-mail jest jedyną operacją »odzyskania dostępu« i jest udokumentowana w przewodniku organizatora (N-07)" (`E3-panel-administratora.md`, E3-11). Bez tego dokumentu organizator dzwoni do utrzymującego system przy każdej czynności, a przy 2000 uczestników to setki telefonów.

**Zależy od:** N-01, E3-13, E3-14

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/przewodnik-organizatora.md` | przewodnik: logowanie, kontekst pielgrzymki, uczestnicy, eksport, zgody, sytuacje awaryjne, słowniczek |
| utwórz | `docs/przewodnik-organizatora/obrazy/**` | zrzuty ekranu (360 px i 1280 px) z danymi fikcyjnymi |
| utwórz | `scripts/check-plain-polish.mjs` | kontrola języka: zakaz żargonu, długość zdań, obecność słowniczka |
| zmień | `apps/admin/src/locales/pl.json` | brakujące etykiety używane w przewodniku (jeśli odwołują się do ekranu) |
| zmień | `docs/architecture/README.md` | link do przewodnika z opisem „dla organizatora pielgrzymki" |

**Jak to zrobić (kroki):**
1. Struktura dokumentu (każda sekcja kończy się zdaniem „Jeśli coś się nie zgadza — zadzwoń pod numer …/napisz na …", bez żargonu): (1) „Jak się zalogować" — e-mail, kod z wiadomości, 15 minut ważności, co zrobić, gdy kod nie przyszedł (sprawdź spam, odczekaj minutę, wyślij ponownie), kiedy kod przestaje działać (5 błędnych prób); (2) „Którą pielgrzymkę widzę" — przełącznik kontekstu, wielka litera i nazwa na górze ekranu, co zrobić, gdy widzisz nie swoją pielgrzymkę (zatrzymaj się, nie edytuj); (3) „Lista uczestników" — wyszukiwanie, filtr, sortowanie, otwarcie karty uczestnika, co oznaczają kolory i statusy; (4) „Dodanie uczestnika bez konta" (zapis „papierowy"); (5) „Eksport listy" — CSV do Excela, kiedy go używać, gdzie zapisywać plik, dlaczego nie wysyłać go mailem bez zabezpieczenia; (6) „Zgody i dane osobowe" — co oznacza zgoda na dane o zdrowiu, jak wygląda wycofanie zgody, co zrobić, gdy uczestnik prosi o usunięcie danych (krok po kroku, z terminem 30 dni); (7) „Gdy pielgrzym nie może się zalogować" — jedyna ścieżka: zmiana adresu e-mail w panelu (E3-11), z ostrzeżeniem, że stary adres traci dostęp; (8) „Czego nie robić" — nie używać panelu `/_/`, nie edytować bazy, nie wysyłać danych uczestników w otwartym mailu, nie udostępniać konta; (9) „Przed wyjazdem" — lista kontrolna na tydzień przed (wydruk listy, sprawdzenie telefonów kontaktowych, wyeksportowanie danych medycznych w formie papierowej, przypomnienie uczestnikom o zalogowaniu się w domu, sprawdzenie, czy zapisy są zamknięte).
2. Zrzuty ekranu: 360 px (telefon) i 1280 px (laptop) dla każdego kluczowego ekranu — organizator pracuje z telefonu na trasie. Wszystkie zrzuty wykonaj na **danych fikcyjnych** (`example.com`, „Jan Przykładowy"), zgodnie z AGENTS.md § 5 i T-14; sprawdź, czy w tle nie widać prawdziwych nazwisk.
3. Słowniczek na końcu: tabela „trudne słowo → co to znaczy po ludzku" — minimum 15 pozycji (`kontekst pielgrzymki` → „wybrana pielgrzymka", `eksport CSV` → „plik do Excela", `zgoda art. 9` → „zgoda na informacje o zdrowiu", `retencja` → „jak długo trzymamy dane", `OTP/kod jednorazowy`, `rola administratora`, `publikacja pielgrzymki`, `archiwizacja`, `log dostępu`, `backup` → „kopia zapasowa", `synchronizacja`, `service worker` → „mechanizm offline w aplikacji", `cache`, `wersja aplikacji`, `zgłoszenie do organizatora`).
4. Zadania organizatora w prostym języku, z czasem wykonania: „dodanie uczestnika — 2 minuty", „eksport listy — 1 minuta", „obsługa wniosku o usunięcie danych — 10 minut + termin 30 dni". Podaj numer kroków, nie opis.
5. `check-plain-polish.mjs`: (a) lista zakazanych słów (`commit`, `deployment`, `endpoint`, `migracja`, `repozytorium`, `API`, `kontener`, `Docker`, `service worker`, `cache`, `kontekst`, `implementacja`, `konfiguracja` — dozwolone **wyłącznie** w słowniczku po prawej stronie tabeli); (b) maksymalna długość zdania 20 słów (liczona po kropkach); (c) każdy nagłówek listy kontrolnej zaczyna się od czasownika w trybie rozkazującym („Sprawdź…", „Wydrukuj…"); (d) dokument zawiera sekcję „Słowniczek" z co najmniej 15 pozycjami; (e) każde odwołanie do ekranu ma etykietę w `pl.json` (asercja po kluczach). Kod 1 przy naruszeniu z numerem linii.
6. Zweryfikuj przewodnik **wykonaniem**: przejdź wszystkie kroki w panelu na środowisku lokalnym z danymi z seeda (B-12) i zapisz, w których miejscach się zgubiłeś — każde takie miejsce to brakujący krok, a nie wina czytelnika. Wynik (lista poprawek) wklej do PR.
7. Dodaj do dokumentu sekcję „Kto pomaga" (role, nie nazwiska) i wersję dokumentu z datą; przy zmianie panelu (E3) aktualizacja przewodnika jest częścią zadania, nie „osobnym pomysłem" — wskaż to w `CONTRIBUTING.md` (N-02).
8. Nie opisuj w przewodniku funkcji, których nie ma (AGENTS.md § 10.3): jeśli coś jest `[PLANOWANE]`, oznacz to wprost i podaj, kiedy będzie gotowe (albo pomiń).

**Kontrakt / interfejsy:**
- `node scripts/check-plain-polish.mjs` → kod 0/1 z listą naruszeń (`<linia>: zakazane słowo "endpoint"` / `<linia>: zdanie 27 słów`).
- Stała `FORBIDDEN_TERMS` i `ALLOWED_IN_GLOSSARY` w skrypcie — jedno miejsce definicji; rozszerzanie listy wymaga uzasadnienia w PR.
- Konwencja odwołań do ekranów: `(ekran: „Uczestnicy" → przycisk „Eksportuj")` — etykiety dokładnie takie, jak w `pl.json`, żeby organizator znalazł je na ekranie.
- Zasada wiążąca: przewodnik nie zawiera ani jednego zrzutu ekranu z prawdziwymi danymi osobowymi; każdy zrzut ma podpis, co pokazuje.

**Testy (obowiązkowe):**
- `tests/unit/docs/check-plain-polish.spec.ts` (fixture'y): (a) tekst z `endpoint` poza słowniczkiem → kod 1; (b) zdanie 25 słów → kod 1; (c) słowniczek z 10 pozycjami → kod 1; (d) odwołanie do nieistniejącej etykiety w `pl.json` → kod 1; (e) poprawny tekst → kod 0.
- Test higieny (spójny z T-14): skan katalogu `docs/przewodnik-organizatora/obrazy/**` pod kątem nazw plików sugerujących prawdziwe dane (np. `lista-uczestnikow-2026-real.png`) oraz obecności adresów spoza `example.com` w opisach obrazów (alt).
- Test spójności: każda etykieta przycisku użyta w przewodniku istnieje w `pl.json` (dowód: wynik skryptu).
- Test negatywny: użycie zakazanego słowa poza słowniczkiem, zdanie dłuższe niż 20 słów oraz odwołanie do etykiety nieistniejącej w `pl.json` są odrzucane przez skrypt (kod 1).
- Komenda: `node scripts/check-plain-polish.mjs`, `npm run test:unit -- check-plain-polish`.

**Kryteria akceptacji:**
- [ ] Organizator przechodzi przewodnik krok po kroku bez pytania o nic — potwierdzone próbą wykonania i listą poprawek.
- [ ] Dziewięć sekcji z kroku 1 istnieje, w tym „Czego nie robić" i „Przed wyjazdem".
- [ ] Słowniczek ma co najmniej 15 pozycji i wyjaśnia każde użyte trudne słowo.
- [ ] Wszystkie zrzuty ekranu są na danych fikcyjnych (dowód: zrzuty + wynik testu higieny).
- [ ] Każde odwołanie do ekranu używa etykiety istniejącej w `pl.json`.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-plain-polish.mjs` → wynik.
- Cztery zrzuty ekranu (360 px) z przewodnika: logowanie, kontekst pielgrzymki, lista uczestników, eksport.
- Wklejona lista wniosków z próby wykonania („w kroku 4 brakuje informacji, gdzie jest przycisk…").
- Wklejony słowniczek (15 pozycji).

**ADR:** ADR-0008 (teksty z locale), ADR-0010 pkt 3 i 5 (zgody oraz prawa osób w języku zrozumiałym dla organizatora), ADR-0007 pkt 6 (panel pod `/admin/`), AGENTS.md § 1 (grupa docelowa 30–70 lat) i § 5 (zakaz danych osobowych w dokumentacji).
**Ryzyka / uwagi:** Dokument dla nietechnicznego odbiorcy psuje się najszybciej przy każdej zmianie interfejsu — dlatego ma kontrolę etykiet w CI, a aktualizacja przy zmianie panelu jest obowiązkowa. Nie tłumacz na „prosty język" treści prawnych (klauzul) — przewodnik mówi, **gdzie** je znaleźć i **co zrobić**, a nie zastępuje klauzuli. Zrzuty ekranu to najczęstsze źródło wycieku danych osobowych do repozytorium: rób je wyłącznie na seedzie demonstracyjnym (B-12).

---

## N-08 — Indeks ADR i lista tematów wymagających nowych ADR-ów

**Cel:** `docs/adr/README.md` jest kompletnym indeksem decyzji (każdy plik ADR ma wiersz, każdy wiersz wskazuje istniejący plik), zawiera tabelę erraty z odwołaniami do zadań, które się zmieniły po zatwierdzeniu ADR-ów, oraz listę tematów, które **wymagają** nowego ADR-a przed kodem.

**Kontekst:** ADR-ów zatwierdzonych nie edytujemy (AGENTS.md § 10.1 i `docs/adr/README.md` „Zasady" pkt 3), a mimo to zawierają one odwołania, które się zestarzały: ADR-0002 mówi o wersji „0.30.x" i zadaniu `K1`, ADR-0009 o zadaniach `D-01..D-20`, ADR-0010 o `R-01..R-12`, a ADR-0002 § 7 wskazuje zadanie `D-07` dla procedury odtworzenia (w E7 procedura odtworzenia ma inne ID). Rozjazdy są nieuniknione przy równoległym pisaniu backlogu — problem pojawia się wtedy, gdy nowa osoba szuka zadania, którego nie ma. Indeks ADR jest właściwym miejscem na erratę, bo sam nie jest ADR-em. Dodatkowo brakuje listy tematów, dla których **brakuje** decyzji (a kod bez ADR-a jest zakazany — ADR-0011 pkt 1 i ADR-0008 są tego przykładami).

**Zależy od:** —

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `docs/adr/README.md` | indeks z datami i statusami, sekcja „Errata: odwołania do zadań", sekcja „Kandydaci na nowe ADR-y" |
| utwórz | `scripts/check-adr-index.mjs` | walidacja indeksu i plików ADR |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/check-adr-index.mjs` |
| zmień | `docs/adr/0000-szablon.md` | przypomnienie o sekcji „Rozważone alternatywy" (bez niej ADR nie przechodzi — `docs/adr/README.md` „Zasady" pkt 5) |

**Jak to zrobić (kroki):**
1. Sprawdź indeks pozycja po pozycji: numer, tytuł, status (`Zatwierdzony`, `Zastąpiony przez ADR-XXXX`, `Odrzucony`, `Proponowany`), data; każdy plik `docs/adr/NNNN-*.md` (poza `0000-szablon.md`) musi mieć dokładnie jeden wiersz, a każdy wiersz — istniejący plik. Uzupełnij brakujące daty i statusy.
2. Dodaj sekcję „Errata: odwołania do zadań (stan na <data>)" — tabela: ADR → miejsce w ADR → odwołanie w ADR → **aktualne** ID/stan → wyjaśnienie. Minimum: ADR-0002 (wersja `0.30.x` → `PB_VERSION=0.40.5` wg ADR-0011; `K1` → B-01), ADR-0002 § 7 (`pocketbase backup` → Backups API + kopia wolumenu wg ADR-0011 pkt 3; `D-07` jako procedura odtworzenia → zadanie backupu/odtworzenia w E7), ADR-0009 (zakres numeracji `D-01..D-20` → zbiór faktyczny), ADR-0010 (`R-01..R-12` → `R-01..R-14`; maskowanie logów opisywane w § 7 jako `R-04` → faktycznie R-05), ADR-0009 (zadanie `D-0x` dla budżetów wydajności → D-05/D-16 zależnie od numeracji E7), ADR-0003 (`B-0x` dla SPF/DKIM/DMARC → R-10). **Nie zmieniaj treści ADR-ów** — errata żyje wyłącznie w indeksie.
3. Sekcja „Kandydaci na nowe ADR-y" (tabela: temat → dlaczego wymaga decyzji → zadanie/blokada → właściciel): (a) **powiadomienia push** (C-03 — wymaga ADR-0012; brak decyzji blokuje implementację); (b) **analityka i telemetria** (ADR-0010 zakazuje wywołań do zewnętrznych API bez zgody użytkownika — potrzebna decyzja, czy w ogóle mierzymy cokolwiek poza lokalnym pomiarem wydajności z P-10); (c) **wielojęzyczność EN** (ADR-0008 wybiera tylko polski w v1 — włączenie EN wymaga nowej decyzji i przeglądu treści RODO); (d) **migracja na Postgres/Supabase** (recon § 4 opisuje warunki: analityka SQL, współbieżność zapisu, HA — decyzja przed, nie po); (e) **proxy kafelków mapy** (R-06: dziś kafelki pobiera przeglądarka użytkownika, co ujawnia adres IP podmiotowi trzeciemu); (f) **CSP bez `unsafe-inline` dla stylów** (nonce/hash — R-06 odnotowuje dług); (g) **przechowywanie treści jako markdown zamiast HTML** (R-07 „Ryzyka": rich text w bazie to dług); (h) **Litestream / replikacja ciągła** (ADR-0011 pkt 3 wspomina jako opcję; decyzja wymaga porównania z backupem dwuwariantowym); (i) **MFA dla organizatorów** (rodo.md § 7.1 wymienia jako dług).
4. Każdy kandydat ma w tabeli oznaczenie, czy **blokuje** jakieś zadanie: powiadomienia push blokują C-03, reszta to decyzje „przed pierwszym użyciem" (nie blokują v1). To rozróżnienie jest kluczowe — inaczej lista staje się zbiorem życzeń (AGENTS.md § 2.1, YAGNI).
5. `check-adr-index.mjs`: (a) każdy plik `docs/adr/NNNN-*.md` ma wiersz w indeksie i odwrotnie; (b) numeracja jest ciągła i bez duplikatów; (c) status pochodzi ze zbioru dozwolonych wartości; (d) ADR ze statusem `Zastąpiony przez ADR-XXXX` wskazuje istniejący numer; (e) każdy ADR (poza szablonem) ma sekcję „Rozważone alternatywy" (`docs/adr/README.md` „Zasady" pkt 5); (f) data w wierszu indeksu jest zgodna z datą w nagłówku pliku. Kod 1 przy każdym naruszeniu z nazwą pliku.
6. Weryfikacja erraty: dla każdego wiersza erraty sprawdź, że wskazane ID istnieje w `docs/backlog/epiki/*.md` — to ten sam mechanizm, którego używa R-01 w `check-rodo.mjs`; nie duplikuj kodu, jeśli da się wydzielić wspólną funkcję (albo świadomie powtórz 10 linii, ADR-0001 „YAGNI" vs § 2.1 AGENTS.md — wybór opisz w PR).
7. Dodaj do indeksu sekcję „Jak zgłosić nowy ADR" (procedura z `docs/adr/README.md` jest, ale brakuje jej miejsca w cyklu pracy): ADR w tym samym PR-ze co implementacja, ale jako **osobny commit** (`docs/adr/README.md` „Zasady" pkt 7) — z linkiem do N-02.

**Kontrakt / interfejsy:**
- `node scripts/check-adr-index.mjs` → kod 0/1; wypisuje `<plik>: brak wiersza w indeksie` / `<wiersz>: plik nie istnieje` / `<plik>: brak sekcji "Rozważone alternatywy"`.
- `interface AdrIndexRow { number: string; title: string; status: 'Zatwierdzony' | 'Zastąpiony przez ADR-XXXX' | 'Odrzucony' | 'Proponowany'; date: string; file: string }`
- `interface ErrataRow { adr: string; location: string; staleReference: string; currentState: string; explanation: string }`
- Zasada wiążąca: treść zatwierdzonych ADR-ów nie jest modyfikowana; każdy rozjazd trafia do erraty w indeksie (AGENTS.md § 10.1).

**Testy (obowiązkowe):**
- `tests/unit/docs/check-adr-index.spec.ts` (fixture'y): (a) plik ADR bez wiersza w indeksie → kod 1; (b) wiersz wskazujący nieistniejący plik → kod 1; (c) status spoza zbioru → kod 1; (d) ADR bez „Rozważone alternatywy" → kod 1; (e) poprawny indeks → kod 0.
- Test erraty: każdy wiersz erraty wskazuje ID istniejące w backlogu (asercja na zbiór ID z epików) — wiersz z nieistniejącym ID jest błędem, bo errata ma być nawigacją, a nie kolejnym rozjazdem.
- Test kompletności kandydatów: tabela zawiera wszystkie tematy z kroku 3 (asercja na listę tematów w stałej skryptu) — dzięki temu „wypadnięcie" tematu z listy jest widoczne w CI.
- Komenda: `node scripts/check-adr-index.mjs`, `npm run test:unit -- check-adr-index`.

**Kryteria akceptacji:**
- [ ] Indeks jest kompletny i spójny z plikami (dowód: wynik skryptu, zero naruszeń).
- [ ] Sekcja erraty zawiera co najmniej sześć wierszy i nie zmienia treści żadnego ADR-a (dowód: `git diff` pokazuje zmiany wyłącznie w `docs/adr/README.md`).
- [ ] Lista kandydatów na ADR-y zawiera wszystkie tematy z kroku 3 z oznaczeniem, czy blokują zadanie.
- [ ] Powiadomienia push (C-03) są wskazane jako wymagające ADR-0012 i blokujące implementację.
- [ ] Skrypt kontrolny działa w CI i failuje na niekompletnym indeksie (dowód: czerwony przebieg).

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-adr-index.mjs` → wynik 0 + lista 11 ADR-ów.
- `git diff --stat docs/adr/` → wyłącznie `README.md` (dowód, że nie edytowano ADR-ów).
- Wklejona tabela erraty (6 wierszy) i tabela kandydatów na ADR-y.
- Wklejony czerwony przebieg skryptu po celowym usunięciu wiersza z indeksu.

**ADR:** ADR-0006 (powiązania z zadaniami), ADR-0011 (przykład ADR-a korygującego poprzednie decyzje bez ich edycji), `docs/adr/README.md` „Zasady" pkt 1–7, AGENTS.md § 10.1 i § 10.3.
**Ryzyka / uwagi:** Errata może stać się drugim ADR-em, jeśli zacznie interpretować decyzje — jej rola to **nawigacja**, nie zmiana treści. Lista kandydatów na ADR-y to nie plan pracy: pozycje nieblokujące nie mają terminu i nie wolno ich „przy okazji" implementować (AGENTS.md § 2.1). Sekcja erraty wymaga daty — bez niej nie wiadomo, czy jest aktualna.

---

## N-09 — Przewodnik dla agentów AI po `AGENTS.md`

**Cel:** agent AI (i osoba nadzorująca jego pracę) ma praktyczny przewodnik: jak czytać repozytorium, jak formułować zadanie, jak wygląda poprawny dowód wykonania, jak wygląda procedura zgody na operacje w GitHubie i jakie zachowania są błędem — bez duplikowania treści `AGENTS.md`, tylko z linkami i przykładami.

**Kontekst:** `AGENTS.md` (23 kB) jest dokumentem nadrzędnym, ale jest **zbiorem zasad**, nie instrukcją postępowania: mówi „nie pushuj bez zgody" (pkt § 3), ale nie pokazuje, jak wygląda krok po kroku praca nad zadaniem z backlogu ani jak wygląda dobry raport końcowy (poza listą zakazanych sformułowań w § 2.3). Repozytorium jest współtworzone przez wielu agentów równolegle — w tej sesji sami widzieliśmy kolizję zapisów do jednego pliku, którą trzeba było rozstrzygać ręcznie. Ten dokument jest miejscem, w którym zapisujemy zasady współpracy agentów: zakres zapisu, kolejność, przekazywanie pracy, weryfikacja cudzych zmian.

**Zależy od:** N-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/agents-przewodnik.md` | przewodnik praktyczny (linki do `AGENTS.md`, zero kopiowania) |
| utwórz | `scripts/check-agents-docs.mjs` | walidacja odwołań ``X`, linków i zakazu duplikowania treści |
| zmień | `AGENTS.md` | jedno zdanie w § 14 (Powiązane dokumenty) z linkiem do przewodnika — jeśli właściciel dokumentu wyrazi zgodę |
| zmień | `CONTRIBUTING.md` | link „pracujesz z agentem AI? przeczytaj N-09" (uzupełnienie N-02) |

**Jak to zrobić (kroki):**
1. Sekcja „Zanim zaczniesz" — kolejność czytania (ADR-y → `docs/architecture/README.md` → `model-danych.md` § 3–4 → zadanie z backlogu → kod i jego testy) i zasada „nie zgaduj nazw kolekcji, pól ani endpointów — sprawdź w migracjach i w `packages/api-client`" (AGENTS.md § 2.2).
2. Sekcja „Jak wygląda zadanie, które da się wykonać" — wzorzec promptu: ID zadania + zakres plików + kryteria akceptacji + wymagany dowód + czego **nie** ruszać. Trzy przykłady (dobry prompt, prompt zbyt ogólny, prompt z konfliktem zakresów) i wyjaśnienie, dlaczego drugi i trzeci kończą się stratą pracy.
3. Sekcja „Zakres zapisu i praca równoległa" — zasady wypracowane w tym projekcie: jedno zadanie = jeden właściciel pliku; przy pracy równoległej najpierw ustal zakresy plików, potem pisz; przed edycją przeczytaj plik (obowiązkowe w tym repozytorium); przy konflikcie wersji pliku przeczytaj ponownie i nałóż zmianę na nową treść, nie nadpisuj; jeśli dwa zadania dotyczą tego samego pliku — zatrzymaj się i zapytaj.
4. Sekcja „Dowód zamiast zapewnienia" — wzór raportu końcowego: polecenia, ich wynik (fragment), lista plików ze zmianami, czego nie udało się ustalić, lista ryzyk. Wklej przykład **dobrego** raportu (z wynikiem testu) i **złego** („zaimplementowano zgodnie z wymaganiami").
5. Sekcja „Operacje na GitHubie" — powtórzenie procedury z `AGENTS.md` § 3 w formie listy kontrolnej: co wolno bez zgody (`git add`, `git commit` lokalnie, gałęzie, uruchamianie testów), czego nie wolno (`git push`, `gh pr create`, `gh issue create`, `docker push`, zmiana ustawień repozytorium), jak wygląda blok zgody do przedstawienia człowiekowi i że po zgodzie wykonuje się **tylko** tę jedną operację.
6. Sekcja „Czego agent nie robi" — lista z realnymi przykładami z tego repozytorium: nie wymyśla nazw kolekcji (np. `consents`, gdy model ma pola zgód w `participants`), nie tworzy ADR-a po kodzie, nie edytuje zatwierdzonych ADR-ów, nie dodaje zależności bez trzech pytań z § 7, nie wstawia komentarza odroczenia bez numeru issue, nie wpisuje danych osobowych do seedów i zrzutów ekranu, nie wyłącza reguł dostępu „na czas testów", nie używa `as any`, nie tworzy plików w katalogu głównym.
7. Sekcja „Przekazanie pracy" — jak kończyć pracę, żeby dała się zweryfikować: lista plików, wykonane polecenia, nierozstrzygnięte pytania, propozycje nowych zadań (zamiast cichego rozszerzania zakresu), informacja o nieaktualnych dokumentach znalezionych po drodze.
8. Sekcja „Budżet kontekstu" — praktyka: czytaj `model-danych.md` § 3 przed każdą zmianą w danych; nie wklejaj całych plików do rozmowy, jeśli wystarczy fragment; przy dużym zadaniu podziel je na kroki i zapisuj ustalenia w pliku, nie w rozmowie.
9. `check-agents-docs.mjs`: (a) każde odwołanie `AGENTS.md` § N wskazuje istniejącą sekcję numerowaną w `AGENTS.md` (lista nagłówków `## N.`); (b) każdy link względny istnieje; (c) przewodnik **nie duplikuje** treści: skrypt wykrywa ciągi dłuższe niż 25 słów identyczne z `AGENTS.md` (z tolerancją na białe znaki) i failuje — dokument ma linkować, nie kopiować; (d) każda komenda użyta w przewodniku istnieje w `package.json` albo jest oznaczona jako `gh`/`[tylko człowiek]`.
10. Jeśli właściciel `AGENTS.md` wyrazi zgodę (to jego dokument), dopisz w § 14 jedno zdanie z linkiem do przewodnika. Bez zgody — link umieść wyłącznie w `CONTRIBUTING.md` i w `README.md`. Nie zmieniaj treści zasad w `AGENTS.md`.

**Kontrakt / interfejsy:**
- `node scripts/check-agents-docs.mjs` → kod 0/1; wypisuje `<linia>: odwołanie do nieistniejącej sekcji AGENTS.md` / `<linia>: 31 słów skopiowanych z AGENTS.md`.
- Konwencja odwołań w przewodniku: `AGENTS.md` § <numer> (numer sekcji, nie link kotwicy — kotwice zmieniają się przy edycji nagłówków).
- Zasada wiążąca: przewodnik nie powtarza zasad — cytuje numer i linkuje; jedyne dosłowne cytaty to blok zgody z § 3.3 (bo jest szablonem) i lista zakazanych sformułowań z § 2.3.

**Testy (obowiązkowe):**
- `tests/unit/docs/check-agents-docs.spec.ts` (fixture'y): (a) odwołanie `AGENTS.md § 99` → kod 1; (b) 30 słów skopiowanych z `AGENTS.md` → kod 1; (c) 20 słów wspólnych (np. cytat szablonu) → kod 0; (d) link do nieistniejącego pliku → kod 1.
- Test kompletności: przewodnik zawiera wszystkie sekcje z kroków 1–8 (asercja na nagłówki).
- Test praktyczny (dowód): wykonaj zadanie testowe (np. dodanie brakującego linku w dokumentacji) ściśle według przewodnika i wklej raport końcowy w formacie z sekcji 4 — dowód, że przewodnik prowadzi do wykonalnego rezultatu.
- Test negatywny: wklejenie 30 słów skopiowanych z `AGENTS.md` oraz odwołanie do nieistniejącej sekcji są odrzucane przez skrypt (kod 1) — przewodnik nie może stać się drugim źródłem zasad.
- Komenda: `node scripts/check-agents-docs.mjs`, `npm run test:unit -- check-agents-docs`.

**Kryteria akceptacji:**
- [ ] Przewodnik zawiera osiem sekcji praktycznych z przykładami złych i dobrych zachowań.
- [ ] Skrypt wykrywa skopiowaną treść i nieistniejące odwołania do sekcji `AGENTS.md`.
- [ ] Zasady z `AGENTS.md` są linkowane, nie powtarzane (dowód: wynik skryptu).
- [ ] Sekcja o operacjach na GitHubie zawiera pełną listę kontrolną i blok zgody.
- [ ] Raport końcowy z zadania testowego jest wklejony jako wzór.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-agents-docs.mjs` → wynik 0 z liczbą odwołań.
- Wklejony wzór dobrego raportu końcowego i lista zakazanych sformułowań.
- Wklejony fragment listy kontrolnej operacji na GitHubie.
- Wklejony czerwony przebieg skryptu po wklejeniu 30 słów z `AGENTS.md`.

**ADR:** AGENTS.md § 2.2, § 2.3, § 3, § 5, § 7, § 10.1 (zasady, które przewodnik praktycznie objaśnia), ADR-0010 pkt 1 (dane fikcyjne), ADR-0006 pkt 1 (TDD jako sygnał zwrotny dla agenta).
**Ryzyka / uwagi:** Duplikowanie zasad to główny tryb awarii tego dokumentu — po zmianie `AGENTS.md` przewodnik cicho się rozjeżdża, dlatego test porównuje treść. Przewodnik nie może być „drugim źródłem prawdy": w razie sprzeczności obowiązuje `AGENTS.md` (zapisane wprost w nagłówku przewodnika). Nie wpisuj do przewodnika nazw konkretnych modeli ani narzędzi AI — dokument ma być użyteczny dla każdego agenta i każdej osoby nadzorującej.

---

## N-10 — Konwencja changeloga i release notes

**Cel:** każde wydanie ma wpis w `CHANGELOG.md` w formacie zrozumiałym dla człowieka (co się zmieniło i co to znaczy dla pielgrzyma oraz organizatora), generowany z historii commitów skryptem bez nowych zależności, a wydanie bez wpisu jest wykrywane w CI.

**Kontekst:** ADR-0009 pkt 3 opisuje wdrożenie po tagu `v*` i powiadomienie o wyniku, ale nie mówi, gdzie zapisać, co się zmieniło — a odbiorcami zmian są nietechniczni organizatorzy (AGENTS.md § 1). Prototyp nie ma żadnej historii wydań (jedna aplikacja bez wersjonowania). Format Conventional Commits (AGENTS.md § 4.2) daje gotowe dane wejściowe: typ commita mówi, do której sekcji changeloga trafi zmiana.

**Zależy od:** N-08, D-08

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `CHANGELOG.md` | format Keep a Changelog: `Dodane`, `Zmienione`, `Poprawione`, `Bezpieczeństwo`, `Zmiany niekompatybilne` |
| utwórz | `scripts/changelog.mjs` | generator wpisu z `git log` między tagami (bez nowej zależności) |
| utwórz | `scripts/check-changelog.mjs` | kontrola, że każde wydanie (tag `v*`) ma wpis |
| zmień | `CONTRIBUTING.md` | sekcja „Wydanie: jak przygotować release notes" (uzupełnienie N-02) |
| zmień | `docs/architecture/operacje.md` | § 2: krok „wpis w CHANGELOG i release notes przed tagiem" |

**Jak to zrobić (kroki):**
1. Format: `CHANGELOG.md` w układzie Keep a Changelog, wersjonowanie SemVer (`MAJOR.MINOR.PATCH`), sekcje w kolejności: `Zmiany niekompatybilne`, `Dodane`, `Zmienione`, `Poprawione`, `Bezpieczeństwo`, `Wydajność`. Każdy wpis: krótkie zdanie po polsku + numer zadania (`T-05`) albo numer issue. Nagłówek wersji: `## [0.2.0] — 2026-11-02`.
2. Mapowanie typów commitów na sekcje: `feat` → Dodane, `fix` → Poprawione, `perf` → Wydajność, `refactor` → Zmienione (bez wpisu, jeśli niewidoczne dla użytkownika), `security`/`fix` dotyczący bezpieczeństwa → Bezpieczeństwo, `BREAKING CHANGE` → Zmiany niekompatybilne, `docs`/`test`/`chore`/`ci` → pomijane.
3. `changelog.mjs` (ok. 80 linii, bez zależności): czyta `git log <poprzedni-tag>..<bieżący-tag> --pretty=%H|%s|%b`, parsuje Conventional Commits, grupuje po sekcjach, wypisuje szkic wpisu na standardowe wyjście (`--write` dopisuje do `CHANGELOG.md`). Odrzuć `release-please` i podobne boty: wymagają uprawnień do zapisu w repozytorium (a agent nie ma zgody na operacje w GitHubie, AGENTS.md § 3) i generują commity, których nikt nie czyta. Wybór opisz w nagłówku skryptu.
4. Release notes dla człowieka (sekcja w tym samym wpisie albo osobny plik `docs/wydania/vX.Y.Z.md`): (a) „Co nowego dla pielgrzyma" (2–3 zdania bez żargonu, wzorzec języka jak N-07); (b) „Co nowego dla organizatora"; (c) „Wymagane działania" (np. nowe pole w formularzu, zmiana w uprawnieniach); (d) „Zmiany w danych osobowych/RODO" (jeśli dotyczy — link do `rodo.md`); (e) „Migracje i rollback" (czy migracja jest odwracalna, jaki tag obrazu jest poprzedni, czy backup przed wdrożeniem jest obowiązkowy); (f) „Znane problemy". Sekcja (e) jest wymagana, bo ADR-0009 pkt 10 i operacje.md § 2.3 wprost mówią, że rollback kodu nie cofa migracji.
5. Proces wydania: przygotuj wpis → przeczytaj i **popraw** szkic (generator nie pisze po polsku za człowieka) → commit `docs(changelog): wydanie X.Y.Z` → tag `vX.Y.Z` (push wyłącznie za zgodą człowieka, AGENTS.md § 3) → workflow wdrożeniowy (D-08) wkleja release notes do powiadomienia o wyniku.
6. `check-changelog.mjs`: dla każdego tagu `v*` w repozytorium istnieje wpis w `CHANGELOG.md` z tą samą wersją i datą; kod 1 przy braku. Uruchamiane w CI po tagu oraz lokalnie przed utworzeniem tagu.
7. Sekcja „Czego nie wpisujemy": wewnętrznych refaktorów bez wpływu na użytkownika, listy commitów (changelog to nie `git log`), danych osobowych i wewnętrznych adresów, informacji o podatnościach przed wydaniem poprawki (koordynacja z R-12/R-13 — ujawnienie przed naprawą jest błędem).
8. Wpisz do `operacje.md` § 2 krok „przed tagiem: wpis w CHANGELOG i release notes" oraz do `CONTRIBUTING.md` krótką instrukcję z komendami (`node scripts/changelog.mjs --from v0.1.0 --to HEAD`).

**Kontrakt / interfejsy:**
- `node scripts/changelog.mjs --from <tag> --to <tag|HEAD> [--write]` → szkic wpisu na stdout; `--write` dopisuje sekcję na początku `CHANGELOG.md`.
- `node scripts/check-changelog.mjs` → kod 0/1; wypisuje `tag v0.2.0: brak wpisu w CHANGELOG.md`.
- `interface ReleaseSection { version: string; date: string; breaking: string[]; added: string[]; changed: string[]; fixed: string[]; security: string[]; performance: string[] }`
- Zasada wiążąca: każdy tag `v*` ma wpis w `CHANGELOG.md`; wpis musi mieć sekcję „Migracje i rollback", jeśli wydanie zawiera migrację.

**Testy (obowiązkowe):**
- `tests/unit/docs/changelog.spec.ts` (fixture z zapisanym wyjściem `git log`, bez zależności od prawdziwej historii): (a) `feat` trafia do `Dodane`, `fix` do `Poprawione`, `perf` do `Wydajność`; (b) commit z `BREAKING CHANGE` w stopce trafia do `Zmiany niekompatybilne`; (c) commit o nieznanym typie (`wip`) jest pomijany **i** zgłaszany jako ostrzeżenie; (d) commit bez numeru zadania jest oznaczany znacznikiem `[brak ID]` do ręcznej korekty.
- `tests/unit/docs/check-changelog.spec.ts`: (a) tag bez wpisu → kod 1; (b) wpis z inną wersją niż tag → kod 1; (c) komplet wpisów → kod 0.
- Test negatywny: utworzenie tagu `v0.9.9` bez wpisu w `CHANGELOG.md` powoduje czerwony przebieg kontroli (dowód: wklejony wynik; tag usuń po próbie lokalnie).
- Komenda: `node scripts/changelog.mjs --from v0.1.0 --to HEAD`, `node scripts/check-changelog.mjs`, `npm run test:unit -- changelog`.

**Kryteria akceptacji:**
- [ ] `CHANGELOG.md` istnieje w formacie Keep a Changelog z sekcjami i wpisem dla bieżącego wydania.
- [ ] Generator działa bez nowych zależności i grupuje zmiany zgodnie z mapowaniem typów commitów.
- [ ] Każdy tag `v*` ma wpis; brak wpisu jest wykrywany skryptem (dowód: czerwony przebieg).
- [ ] Release notes zawierają sekcje „Wymagane działania", „RODO" (jeśli dotyczy) i „Migracje i rollback".
- [ ] Instrukcja przygotowania wydania jest w `CONTRIBUTING.md` i w `operacje.md` § 2.

**Dowód wykonania (wymagany w PR):**
- `node scripts/changelog.mjs --from v0.1.0 --to HEAD` → wklejony szkic wpisu.
- `node scripts/check-changelog.mjs` → wynik 0 i lista tagów z wpisami.
- Wklejony wpis release notes z sekcjami dla pielgrzyma, organizatora i „Migracje i rollback".
- Wklejony wynik testu na fixture z historią commitów.

**ADR:** ADR-0009 pkt 3 i 10 (wydanie po tagu, rollback przez tag obrazu; rollback nie cofa migracji), ADR-0001 (workspaces i skrypty repo), AGENTS.md § 3 (tag i push wyłącznie za zgodą człowieka) i § 4.2 (Conventional Commits).
**Ryzyka / uwagi:** Changelog generowany wyłącznie automatycznie staje się listą commitów — dlatego przegląd i poprawa szkicu przez człowieka jest obowiązkowa, a sekcja „Migracje i rollback" wymagana przy każdym wydaniu z migracją. Nie ujawniaj w changelogu szczegółów podatności przed wydaniem poprawki (koordynacja z R-12 i R-13). Nie umieszczaj w changelogu danych osobowych ani adresów wewnętrznych — to dokument publiczny dla organizatorów.
